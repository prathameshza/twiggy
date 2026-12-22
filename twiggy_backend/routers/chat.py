from __future__ import annotations

import json
from typing import Any, Iterator

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from twiggy_backend.agent.genie import clear_chat_history, load_chat_history, run_genie_turn
from twiggy_backend.config import get_settings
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


@router.post("/transcribe")
async def transcribe_audio(
    file: UploadFile = File(...),
    context: str = Form(default=""),
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, str]:
    """Transcribe a short voice recording with Gemini audio input.

    Used by the web mic when the browser's built-in SpeechRecognition
    service is unavailable (e.g. Chrome 'network' errors in Brave/Edge
    or blocked Google speech endpoints). Auth required; max ~4 MB.
    """
    settings = get_settings()
    if not settings.google_api_key:
        raise HTTPException(status_code=503, detail="Speech transcription is not configured on the server.")

    data = await file.read()
    if not data:
        raise HTTPException(status_code=422, detail="Empty audio recording — tap the mic and try again.")
    if len(data) > 4_000_000:
        raise HTTPException(status_code=413, detail="Recording is too long — please keep it under about 30 seconds.")

    mime_type = (file.content_type or "audio/webm").split(";")[0].strip()
    try:
        from google import genai
        from google.genai import types

        client = genai.Client(api_key=settings.google_api_key)
        resp = client.models.generate_content(
            model=settings.gemini_model,
            contents=[
                types.Part.from_bytes(data=data, mime_type=mime_type),
                (
                    "Transcribe only this audio fragment exactly as spoken in English or Hinglish. "
                    "Return only the transcription text with no extra commentary, and an empty string if there is no speech. "
                    + (f"Previous transcript context for continuity (do not repeat it): {context[-300:]}" if context.strip() else "")
                ),
            ],
            config=types.GenerateContentConfig(temperature=0.0),
        )
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Transcription failed ({type(exc).__name__}). Please try again or type your order.",
        ) from exc
    return {"text": (resp.text or "").strip()}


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
