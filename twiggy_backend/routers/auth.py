from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from twiggy_backend.db import get_conn
from twiggy_backend.services.auth_service import (
    city_default_coords,
    create_access_token,
    create_user,
    get_current_user,
    verify_password,
)
from twiggy_backend.services.guardrails import normalize_allergens

router = APIRouter(prefix="/api", tags=["auth"])


class SignupRequest(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=6, max_length=128)
    name: str = Field(min_length=1, max_length=100)
    city: str = "Bengaluru"
    address: str = Field(min_length=3, max_length=300)
    diet: Literal["veg", "jain", "eggetarian", "nonveg"] = "nonveg"
    allergens: list[str] = Field(default_factory=list)
    default_budget: int = Field(default=500, ge=50, le=50000)


class LoginRequest(BaseModel):
    email: str
    password: str


class ProfileUpdateRequest(BaseModel):
    name: str | None = None
    city: str | None = None
    address: str | None = None
    diet: Literal["veg", "jain", "eggetarian", "nonveg"] | None = None
    allergens: list[str] | None = None
    default_budget: int | None = Field(default=None, ge=50, le=50000)


def _public_user(user: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(user["id"]),
        "email": user["email"],
        "name": user["name"],
        "city": user["city"],
        "address": user["address"],
        "diet": user["diet"],
        "allergens": user.get("allergens", []),
        "default_budget": int(user["default_budget"]),
    }


@router.post("/auth/signup", status_code=status.HTTP_201_CREATED)
def signup(body: SignupRequest) -> dict[str, Any]:
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT 1 FROM users WHERE LOWER(email) = LOWER(%s)", (body.email.strip(),))
            if cur.fetchone():
                raise HTTPException(status_code=409, detail="Email is already registered.")

    user = create_user(
        email=body.email,
        password=body.password,
        name=body.name,
        city=body.city,
        address=body.address,
        diet=body.diet,
        allergens=body.allergens,
        default_budget=body.default_budget,
    )
    token = create_access_token(user["id"], user["email"])
    return {"token": token, "user": _public_user(user)}


@router.post("/auth/login")
def login(body: LoginRequest) -> dict[str, Any]:
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, email, password_hash, name, city, address,
                       diet, allergens, default_budget, is_eval_user
                FROM users
                WHERE LOWER(email) = LOWER(%s)
                """,
                (body.email.strip(),),
            )
            user = cur.fetchone()

    if not user or not verify_password(body.password, user["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    token = create_access_token(str(user["id"]), user["email"], bool(user["is_eval_user"]))
    return {"token": token, "user": _public_user(user)}


@router.get("/profile")
def get_profile(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return {"user": _public_user(user)}


@router.patch("/profile")
def update_profile(
    body: ProfileUpdateRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    city = body.city.strip() if body.city is not None else user["city"]
    lat, lng = city_default_coords(city)
    allergens = normalize_allergens(body.allergens) if body.allergens is not None else user["allergens"]

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                UPDATE users
                SET name = %s,
                    city = %s,
                    address = %s,
                    lat = %s,
                    lng = %s,
                    diet = %s,
                    allergens = %s,
                    default_budget = %s
                WHERE id = %s
                RETURNING id, email, name, city, address, diet, allergens, default_budget
                """,
                (
                    body.name.strip() if body.name is not None else user["name"],
                    city,
                    body.address.strip() if body.address is not None else user["address"],
                    lat,
                    lng,
                    body.diet if body.diet is not None else user["diet"],
                    allergens,
                    body.default_budget if body.default_budget is not None else user["default_budget"],
                    user["id"],
                ),
            )
            updated = cur.fetchone()
    return {"user": _public_user(updated)}
