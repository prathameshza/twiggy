from __future__ import annotations

import json
from typing import Any, Iterator

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from twiggy_backend.agent.genie import clear_chat_history, load_chat_history, run_genie_turn
from twiggy_backend.services.auth_service import get_current_user

router = APIRouter(prefix="/api/chat", tags=["chat"])


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    session_id: str = "default"
    provider: str | None = None


@router.get("/history")
def get_history(
    session_id: str = Query(default="default"),
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    return {"messages": load_chat_history(user["id"], session_id=session_id, limit=40)}


@router.delete("/history")
def reset_history(
    session_id: str = Query(default="default"),
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, str]:
    clear_chat_history(user["id"], session_id=session_id)
    return {"status": "cleared"}


@router.post("")
def chat_stream(
    body: ChatRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> StreamingResponse:
    def event_gen() -> Iterator[str]:
        try:
            for ev in run_genie_turn(
                user,
                body.message,
                session_id=body.session_id,
                persist=True,
                provider=body.provider,
            ):
                yield f"event: {ev['event']}\ndata: {json.dumps(ev['data'])}\n\n"
        except Exception as exc:
            yield f"event: error\ndata: {json.dumps({'message': str(exc)})}\n\n"

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
