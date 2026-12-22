from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from twiggy_backend.services import commerce_service
from twiggy_backend.services.auth_service import get_current_user
from twiggy_backend.services.guardrails import GuardrailError

router = APIRouter(prefix="/api/cart", tags=["cart"])


class AddCartItemRequest(BaseModel):
    dish_id: str
    quantity: int = Field(default=1, ge=1, le=20)
    notes: str = ""
    replace_cart: bool = False


class UpdateCartItemRequest(BaseModel):
    quantity: int = Field(ge=0, le=20)


@router.get("")
def get_cart(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return commerce_service.view_cart(user)


@router.post("/items")
def add_item(
    body: AddCartItemRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    try:
        return commerce_service.add_to_cart(
            user,
            dish_id=body.dish_id,
            quantity=body.quantity,
            notes=body.notes,
            replace_cart=body.replace_cart,
        )
    except GuardrailError as exc:
        raise HTTPException(status_code=400, detail=exc.to_dict()) from exc


@router.patch("/items/{dish_id}")
def update_item(
    dish_id: str,
    body: UpdateCartItemRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    return commerce_service.update_cart_item(user, dish_id=dish_id, quantity=body.quantity)


@router.delete("")
def empty_cart(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return commerce_service.clear_cart(user)


@router.post("/preview")
def preview(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    try:
        return commerce_service.preview_order(user)
    except GuardrailError as exc:
        raise HTTPException(status_code=400, detail=exc.to_dict()) from exc
