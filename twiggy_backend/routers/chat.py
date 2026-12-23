from __future__ import annotations

import json
import re
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any, Iterator

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from twiggy_backend.agent.genie import clear_chat_history, load_chat_history, run_genie_turn
from twiggy_backend.agent.prompts import _ist_meal_context
from twiggy_backend.config import get_settings
from twiggy_backend.db import get_conn
from twiggy_backend.services import commerce_service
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
def transcribe_audio(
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

    data = file.file.read()
    if not data:
        raise HTTPException(status_code=422, detail="Empty audio recording — tap the mic and try again.")
    if len(data) > 4_000_000:
        raise HTTPException(status_code=413, detail="Recording is too long — please keep it under about 30 seconds.")

    mime_type = (file.content_type or "audio/webm").split(";")[0].strip()
    from google import genai
    from google.genai import types

    client = genai.Client(api_key=settings.google_api_key)
    prompt = (
        "Transcribe only this audio fragment exactly as spoken in English or Hinglish. "
        "Return only the transcription text with no extra commentary, no timestamps or timecodes, "
        "and an empty string if there is no speech. "
        "Never repeat words from the previous transcript context. "
        + (f"Previous transcript context for continuity only: {context[-300:]}" if context.strip() else "")
    )
    resp = None
    last_exc: Exception | None = None
    for attempt in range(3):
        try:
            resp = client.models.generate_content(
                model=settings.gemini_model,
                contents=[
                    types.Part.from_bytes(data=data, mime_type=mime_type),
                    prompt,
                ],
                config=types.GenerateContentConfig(temperature=0.0),
            )
            break
        except Exception as exc:
            last_exc = exc
            msg = str(exc).lower()
            if attempt < 2 and any(code in msg for code in ("429", "503", "500", "resource_exhausted", "service unavailable")):
                time.sleep(1.5 * (2**attempt))
                continue
            raise HTTPException(
                status_code=502,
                detail=(
                    "Voice transcription quota limit reached (Gemini free tier) — please type your order, or try again later."
                    if ("429" in msg or "resource_exhausted" in msg)
                    else f"Transcription failed ({type(exc).__name__}). Please try again or type your order."
                ),
            ) from exc
    if resp is None:
        raise HTTPException(
            status_code=502,
            detail=f"Transcription failed ({type(last_exc).__name__ if last_exc else 'UnknownError'}). Please try again or type your order.",
        )
    text = (resp.text or "").strip()
    # Gemini audio sometimes embeds timecodes (e.g. "00:00:546 - 00:02:186")
    # inside the transcript — strip them before returning.
    text = re.sub(r"\b\d{1,2}:\d{2}:\d{2,3}(?:[.,]\d+)?\s*(?:-|–|to)\s*\d{1,2}:\d{2}:\d{2,3}(?:[.,]\d+)?", " ", text)
    text = re.sub(r"\b\d{1,2}:\d{2}:\d{2,3}(?:[.,]\d+)?(?![\d:])", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    # Gemini sometimes answers tone/silence with a bare timestamp like "00:00".
    if text and all(ch.isdigit() or ch in ":.- " for ch in text):
        text = ""
    return {"text": text}


class LiveTokenRequest(BaseModel):
    mode: str = "auto"


_vocab_cache: dict[str, Any] = {"at": 0.0, "words": []}


def _dish_vocabulary() -> list[str]:
    """Dish names used to bias Gemini Live recognition (cached for an hour)."""
    now = time.time()
    if _vocab_cache["words"] and now - float(_vocab_cache["at"]) < 3600:
        return list(_vocab_cache["words"])
    words: list[str] = []
    try:
        with get_conn() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT DISTINCT name FROM dishes ORDER BY name LIMIT 400")
                words = [str(r["name"]) for r in cur.fetchall() if r.get("name")]
    except Exception:
        words = []
    if not words:
        words = ["Kaju Katli", "Vada Pav", "Paneer Tikka", "Biryani", "Masala Dosa", "Momos", "Pav Bhaji"]
    _vocab_cache["at"] = now
    _vocab_cache["words"] = words
    return words


@router.post("/live-token")
def live_token(
    body: LiveTokenRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Mint a short-lived ephemeral token for Gemini Transcribe Live.

    The browser connects directly to the Live API with this token (API key
    never leaves the server), constrained to the transcribe model and this
    session's setup, which is echoed back for the client to send verbatim.
    """
    settings = get_settings()
    if not settings.google_api_key:
        raise HTTPException(status_code=503, detail="Live transcription is not configured on the server.")

    language_codes = ["en-IN"] if body.mode == "english" else []
    setup: dict[str, Any] = {
        "generationConfig": {"responseModalities": ["TEXT"]},
        "inputAudioTranscription": {
            "languageCodes": language_codes,
            "customVocabulary": _dish_vocabulary(),
        },
    }
    expire = (datetime.now(timezone.utc) + timedelta(minutes=30)).strftime("%Y-%m-%dT%H:%M:%SZ")
    payload = {
        "uses": 1,
        "expireTime": expire,
        "bidiGenerateContentSetup": {
            "model": f"models/{settings.live_transcribe_model}",
            **setup,
        },
    }
    req = urllib.request.Request(
        "https://generativelanguage.googleapis.com/v1beta/auth_tokens",
        data=json.dumps(payload).encode("utf-8"),
        headers={"x-goog-api-key": settings.google_api_key, "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            minted = json.loads(resp.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, ValueError) as exc:
        raise HTTPException(
            status_code=502,
            detail="Could not start live transcription. Please try again or type your order.",
        ) from exc
    # The ephemeral token value is returned in the `name` field (auth_tokens/<hex>).
    token = str(minted.get("name") or "")
    if not token:
        raise HTTPException(
            status_code=502,
            detail="Could not start live transcription. Please try again or type your order.",
        )
    return {"token": token, "model": settings.live_transcribe_model, "setup": setup}


def _parse_suggestion_list(text: str) -> list[str] | None:
    import re

    m = re.search(r"\[.*\]", text or "", re.DOTALL)
    if not m:
        return None
    try:
        data = json.loads(m.group(0))
    except Exception:
        return None
    if not isinstance(data, list):
        return None
    out: list[str] = []
    for item in data:
        if isinstance(item, str):
            s = item.strip().strip('"')
            if 8 <= len(s) <= 90 and s not in out:
                out.append(s)
    return out[:3] if len(out) >= 2 else None


def _fallback_suggestions(
    user: dict[str, Any],
    usuals: list[dict[str, Any]],
    top: list[dict[str, Any]],
    recent_user_texts: list[str] | None = None,
) -> list[str]:
    city = user.get("city") or "your city"
    diet = str(user.get("diet") or "nonveg").lower()
    diet_word = {"veg": "veg ", "jain": "Jain ", "eggetarian": "eggetarian "}.get(diet, "")
    cap = max(50, int(user.get("default_budget") or 500) - 29)
    meal = _ist_meal_context().split("(")[-1].rstrip(")")
    pool: list[str] = []
    if usuals:
        pool.append(f"Order my usual from {usuals[0]['restaurant_name']}")
    # Follow-ups grounded in what the user actually discussed recently.
    joined_recent = " ".join(recent_user_texts or []).lower()
    for kw in ("biryani", "paneer", "dosa", "chinese", "noodles", "sweet", "dessert", "momos", "pizza", "burger"):
        if kw in joined_recent:
            pool.append(f"More {kw} options under ₹{cap} in {city}")
            break
    pool.append(f"Something {meal} under ₹{cap} in {city}")
    if top:
        pool.append(f"Show me dishes from {top[0]['name']}")
    pool.append(f"Something spicy {diet_word}under ₹{cap} in 30 min".replace("  ", " "))
    pool.append(f"Top-rated restaurants in {city}")
    pool.append("Kuch light lunch suggest karo")
    out: list[str] = []
    for s in pool:
        if s not in out:
            out.append(s)
    return out[:3]


@router.post("/suggestions")
def chat_suggestions(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """Dynamic starter prompts grounded in the user's profile/usuals/top-rated.

    Tries Gemini, then NVIDIA NIM, then deterministic templates — the UI
    never depends on one provider being up (or under quota).
    """
    usuals: list[dict[str, Any]] = []
    top: list[dict[str, Any]] = []
    try:
        usuals = commerce_service.get_user_usuals(user, limit=3)
    except Exception:
        pass
    try:
        top = commerce_service.search_restaurants(user, limit=5, open_only=True).get("restaurants", [])
    except Exception:
        pass

    # Recent conversation (all sessions, newest last) from chat_messages —
    # the same persisted history the Genie agent itself reads.
    conversation_text = "none yet"
    recent_user_texts: list[str] = []
    try:
        with get_conn() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT role, content FROM chat_messages
                    WHERE user_id = %s
                    ORDER BY created_at DESC LIMIT 24
                    """,
                    (user["id"],),
                )
                conv_rows = cur.fetchall()
        conv_rows.reverse()
        recent_user_texts = [r["content"] for r in conv_rows if r.get("role") == "user" and r.get("content")]
        lines = [f"{r['role']}: {str(r.get('content') or '')[:160]}" for r in conv_rows if r.get("content")]
        if lines:
            conversation_text = "\n".join(lines[-10:])
    except Exception:
        pass

    fallback = _fallback_suggestions(user, usuals, top, recent_user_texts)
    settings = get_settings()
    usuals_text = "; ".join(f"{u['restaurant_name']} ({u['order_count']} orders)" for u in usuals) or "none yet"
    top_text = "; ".join(f"{r['name']} ({r['cuisine']}, {r['rating']})" for r in top) or "none"
    prompt = (
        f"User profile: city={user.get('city')}, diet={user.get('diet')}, "
        f"allergens={', '.join(user.get('allergens') or []) or 'none'}, budget=Rs{user.get('default_budget')}. "
        f"Current time: {_ist_meal_context()}. Past usuals: {usuals_text}. "
        f"Top-rated nearby restaurants: {top_text}. "
        f"Recent conversation with this user (oldest first):\n{conversation_text}. "
        "Return ONLY a JSON array of exactly 3 short food-ordering prompts this user might tap, "
        "e.g. \"Order something spicy veg under Rs300 in 30 min\". Match their diet, allergens, budget and city; "
        "vary the three; one may be Hinglish. Build at least one suggestion on their past orders or recent "
        "conversation where relevant (reorder a usual, follow up a cuisine or dish already discussed). "
        "No extra text."
    )

    def merged(parsed: list[str] | None) -> list[str]:
        out: list[str] = []
        for s in (parsed or []) + fallback:
            if s not in out:
                out.append(s)
        return out[:3]

    if settings.google_api_key:
        try:
            from google import genai
            from google.genai import types

            client = genai.Client(api_key=settings.google_api_key)
            resp = client.models.generate_content(
                model=settings.gemini_model,
                contents=[types.Content(role="user", parts=[types.Part.from_text(text=prompt)])],
                config=types.GenerateContentConfig(
                    system_instruction="You generate short food-ordering starter prompts as a JSON array.",
                    temperature=0.8,
                ),
            )
            parsed = _parse_suggestion_list(resp.text or "")
            if parsed:
                return {"suggestions": merged(parsed), "source": "gemini"}
        except Exception:
            pass

    if settings.nvidia_api_key:
        try:
            from openai import OpenAI

            client = OpenAI(base_url=settings.nvidia_base_url, api_key=settings.nvidia_api_key)
            resp = client.chat.completions.create(
                model=settings.nvidia_model,
                messages=[
                    {"role": "system", "content": "You generate short food-ordering starter prompts as a JSON array."},
                    {"role": "user", "content": prompt},
                ],
                temperature=0.8,
            )
            parsed = _parse_suggestion_list(resp.choices[0].message.content or "")
            if parsed:
                return {"suggestions": merged(parsed), "source": "nvidia"}
        except Exception:
            pass

    return {"suggestions": fallback, "source": "fallback"}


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
            raw = str(exc)
            low = raw.lower()
            if "429" in low or "resource_exhausted" in low or "quota" in low:
                payload = {
                    "code": "QUOTA_EXCEEDED",
                    "message": "Genie's AI service has hit its usage limit. Please try again in a few minutes — your cart and order tools are unaffected.",
                }
            elif "404" in low or "not found" in low or "not supported" in low:
                payload = {
                    "code": "MODEL_UNAVAILABLE",
                    "message": "The AI model is temporarily unavailable. Please try again in a moment.",
                }
            else:
                payload = {
                    "code": "AGENT_ERROR",
                    "message": "Something went wrong while Genie was working. Please try again.",
                }
            yield f"event: error\ndata: {json.dumps(payload)}\n\n"

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
