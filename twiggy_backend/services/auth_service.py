from __future__ import annotations

import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pwdlib import PasswordHash

from twiggy_backend.config import get_settings
from twiggy_backend.db import get_conn
from twiggy_backend.services.guardrails import normalize_allergens

password_hash = PasswordHash.recommended()
bearer_scheme = HTTPBearer(auto_error=False)

# Default city centers for ETA distance calculation when user has no lat/lng
CITY_CENTERS: dict[str, tuple[float, float]] = {
    "bengaluru": (12.9716, 77.5946),
    "mumbai": (19.0760, 72.8777),
    "delhi": (28.6139, 77.2090),
    "pune": (18.5204, 73.8567),
    "hyderabad": (17.3850, 78.4867),
    "chennai": (13.0827, 80.2707),
}

VALID_DIETS = {"veg", "jain", "eggetarian", "nonveg"}


def city_default_coords(city: str) -> tuple[float, float]:
    return CITY_CENTERS.get(city.strip().lower(), CITY_CENTERS["bengaluru"])


def hash_password(plain: str) -> str:
    return password_hash.hash(plain)


def verify_password(plain: str, hashed: str) -> bool:
    return password_hash.verify(plain, hashed)


def create_access_token(user_id: str, email: str, is_eval_user: bool = False) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user_id),
        "email": email,
        "eval": is_eval_user,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=settings.jwt_expire_hours)).timestamp()),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def decode_token_to_user(token: str) -> dict[str, Any]:
    """Decode Bearer JWT and return the fresh user profile row from Postgres."""
    settings = get_settings()
    try:
        payload = jwt.decode(
            token,
            settings.jwt_secret,
            algorithms=[settings.jwt_algorithm],
        )
        user_id = payload.get("sub")
        if not user_id:
            raise ValueError("Missing subject")
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired bearer token.",
        ) from exc

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, email, name, city, address, lat, lng,
                       diet, allergens, default_budget, is_eval_user, created_at
                FROM users
                WHERE id = %s
                """,
                (user_id,),
            )
            user = cur.fetchone()

    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User not found for token.",
        )
    user["id"] = str(user["id"])
    return user


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> dict[str, Any]:
    if not credentials or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing Authorization: Bearer <token> header.",
        )
    return decode_token_to_user(credentials.credentials)


def create_user(
    *,
    email: str,
    password: str,
    name: str,
    city: str,
    address: str,
    diet: str,
    allergens: list[str],
    default_budget: int,
    is_eval_user: bool = False,
) -> dict[str, Any]:
    clean_diet = diet.strip().lower()
    if clean_diet not in VALID_DIETS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid diet '{diet}'. Must be one of: {sorted(VALID_DIETS)}",
        )
    clean_allergens = normalize_allergens(allergens)
    lat, lng = city_default_coords(city)
    pw_hash = hash_password(password)

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO users (
                    email, password_hash, name, city, address, lat, lng,
                    diet, allergens, default_budget, is_eval_user
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                RETURNING id, email, name, city, address, lat, lng,
                          diet, allergens, default_budget, is_eval_user, created_at
                """,
                (
                    email.strip().lower(),
                    pw_hash,
                    name.strip(),
                    city.strip(),
                    address.strip(),
                    lat,
                    lng,
                    clean_diet,
                    clean_allergens,
                    max(50, int(default_budget)),
                    is_eval_user,
                ),
            )
            user = cur.fetchone()
    user["id"] = str(user["id"])
    return user


def create_eval_user_and_token(
    *,
    diet: str,
    allergens: list[str],
    city: str,
    budget: int = 500,
) -> tuple[dict[str, Any], str]:
    short_id = uuid.uuid4().hex[:12]
    email = f"eval-{short_id}@twiggy.local"
    random_pw = secrets.token_urlsafe(24)
    user = create_user(
        email=email,
        password=random_pw,
        name=f"Eval User {short_id[:6]}",
        city=city or "Bengaluru",
        address=f"Eval Delivery Address, {city or 'Bengaluru'}",
        diet=diet,
        allergens=allergens,
        default_budget=budget,
        is_eval_user=True,
    )
    token = create_access_token(user["id"], user["email"], is_eval_user=True)
    return user, token
