from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query

from twiggy_backend.services import commerce_service
from twiggy_backend.services.auth_service import get_current_user
from twiggy_backend.services.guardrails import GuardrailError

router = APIRouter(prefix="/api/restaurants", tags=["restaurants"])


@router.get("")
def list_restaurants(
    query: str | None = None,
    cuisine: str | None = None,
    city: str | None = None,
    veg_only: bool = False,
    max_price: int | None = Query(default=None, ge=0),
    min_rating: float | None = Query(default=None, ge=0, le=5),
    max_eta_minutes: int | None = Query(default=None, ge=1),
    open_only: bool = False,
    min_spice: int | None = Query(default=None, ge=0, le=5),
    safe_only: bool = False,
    limit: int = Query(default=20, ge=1, le=50),
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    return commerce_service.search_restaurants(
        user,
        query=query,
        cuisine=cuisine,
        city=city,
        veg_only=veg_only,
        max_price=max_price,
        min_rating=min_rating,
        max_eta_minutes=max_eta_minutes,
        open_only=open_only,
        min_spice=min_spice,
        safe_only=safe_only,
        limit=limit,
    )


@router.get("/{restaurant_id}/menu")
def restaurant_menu(
    restaurant_id: str,
    safe_only: bool = False,
    max_price: int | None = Query(default=None, ge=0),
    min_spice: int | None = Query(default=None, ge=1, le=5),
    max_spice: int | None = Query(default=None, ge=1, le=5),
    query: str | None = None,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    try:
        return commerce_service.get_menu(
            user,
            restaurant_id=restaurant_id,
            safe_only=safe_only,
            max_price=max_price,
            min_spice=min_spice,
            max_spice=max_spice,
            query=query,
        )
    except GuardrailError as exc:
        raise HTTPException(status_code=404, detail=exc.to_dict()) from exc
