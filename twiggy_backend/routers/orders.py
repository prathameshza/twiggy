from __future__ import annotations

import asyncio
import json
from typing import Any, AsyncIterator

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from twiggy_backend.services import commerce_service
from twiggy_backend.services.auth_service import decode_token_to_user, get_current_user
from twiggy_backend.services.guardrails import GuardrailError

router = APIRouter(prefix="/api/orders", tags=["orders"])


class PlaceOrderRequest(BaseModel):
    confirmation_id: str
    confirm_high_value: bool = False


@router.get("")
def get_orders(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return {"orders": commerce_service.list_orders(user)}


@router.get("/usuals")
def get_usuals(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return {"usuals": commerce_service.get_user_usuals(user)}


@router.post("")
def create_order(
    body: PlaceOrderRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    try:
        return commerce_service.place_order(
            user,
            confirmation_id=body.confirmation_id,
            confirm_high_value=body.confirm_high_value,
        )
    except GuardrailError as exc:
        raise HTTPException(status_code=400, detail=exc.to_dict()) from exc


@router.get("/{order_id}")
def get_order(order_id: str, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    try:
        return commerce_service.track_order(user, order_id=order_id)
    except GuardrailError as exc:
        raise HTTPException(status_code=404, detail=exc.to_dict()) from exc


@router.post("/{order_id}/cancel")
def cancel(order_id: str, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    try:
        return commerce_service.cancel_order(user, order_id=order_id)
    except GuardrailError as exc:
        raise HTTPException(status_code=400, detail=exc.to_dict()) from exc


@router.get("/{order_id}/stream")
async def stream_order_status(
    order_id: str,
    token: str | None = Query(default=None),
) -> StreamingResponse:
    """SSE live order tracker (G3). Accepts ?token= for browser EventSource."""
    if not token:
        raise HTTPException(status_code=401, detail="Missing token query parameter.")
    user = decode_token_to_user(token)

    async def event_gen() -> AsyncIterator[str]:
        last_status = None
        for _ in range(45):  # up to ~180s cleanly inside serverless window
            try:
                order = commerce_service.track_order(user, order_id=order_id)
            except GuardrailError as exc:
                yield f"event: error\ndata: {json.dumps(exc.to_dict())}\n\n"
                return
            if order["status"] != last_status:
                last_status = order["status"]
                yield f"event: status\ndata: {json.dumps(order)}\n\n"
            if order["status"] in {"DELIVERED", "CANCELLED"}:
                return
            await asyncio.sleep(4)

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
