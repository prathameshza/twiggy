from __future__ import annotations

import json
import os
import time
from typing import Any, Iterator

from twiggy_backend.agent.prompts import build_system_prompt
from twiggy_backend.db import get_conn
from twiggy_backend.services import commerce_service
from twiggy_backend.services.guardrails import GuardrailError
from twiggy_backend.services.llm_provider import call_gemini, call_nvidia_nim

MAX_TOOL_ROUNDS = 10

# Gemini quota cooldown: after a 429/quota failure, prefer NVIDIA NIM for a
# while instead of burning every turn on a dead Gemini call first.
_GEMINI_COOLDOWN_UNTIL = 0.0
_GEMINI_COOLDOWN_SECONDS = 600


def _is_quota_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    return "429" in msg or "resource_exhausted" in msg or "quota" in msg


def _nvidia_available() -> bool:
    return bool(os.getenv("NVIDIA_API_KEY", "").strip())


def _gemini_in_cooldown() -> bool:
    return time.time() < _GEMINI_COOLDOWN_UNTIL

# Exact tool schemas matching the 8 MCP tools (+ update/remove cart convenience for multi-turn UX)
TOOL_DECLARATIONS: list[dict[str, Any]] = [
    {
        "name": "search_restaurants",
        "description": "Search restaurants by query, cuisine, city, veg_only, max_price, min_rating, max_eta_minutes, open_only. Pass min_spice (and safe_only=true) for spicy/safe requests so only restaurants with a matching dish are returned.",
        "parameters": {
            "type": "object",
            "properties": {
                "query": {"type": "string"},
                "cuisine": {"type": "string"},
                "city": {"type": "string"},
                "veg_only": {"type": "boolean"},
                "max_price": {"type": "integer"},
                "min_rating": {"type": "number"},
                "max_eta_minutes": {"type": "integer"},
                "open_only": {"type": "boolean"},
                "min_spice": {"type": "integer"},
                "safe_only": {"type": "boolean"},
                "limit": {"type": "integer"},
            },
        },
    },
    {
        "name": "get_menu",
        "description": "Get a restaurant's menu filtered by the user's diet, allergens, max_price, min_spice (1-5), max_spice (1-5), and query.",
        "parameters": {
            "type": "object",
            "properties": {
                "restaurant_id": {"type": "string"},
                "safe_only": {"type": "boolean"},
                "max_price": {"type": "integer"},
                "min_spice": {"type": "integer"},
                "max_spice": {"type": "integer"},
                "query": {"type": "string"},
            },
            "required": ["restaurant_id"],
        },
    },
    {
        "name": "add_to_cart",
        "description": "Add a dish to the user's cart. Items from multiple restaurants accumulate in one cart; only pass replace_cart=true when the user explicitly asks to clear/switch the cart. Hard guardrails block allergens, diet violations, and closed restaurants.",
        "parameters": {
            "type": "object",
            "properties": {
                "dish_id": {"type": "string"},
                "quantity": {"type": "integer"},
                "notes": {"type": "string"},
                "replace_cart": {"type": "boolean"},
            },
            "required": ["dish_id"],
        },
    },
    {
        "name": "update_cart_item",
        "description": "Set exact quantity for a dish already in the cart (use quantity=0 to remove it). Great for 'make it two' or swapping dishes.",
        "parameters": {
            "type": "object",
            "properties": {
                "dish_id": {"type": "string"},
                "quantity": {"type": "integer"},
            },
            "required": ["dish_id", "quantity"],
        },
    },
    {
        "name": "view_cart",
        "description": "View the user's current cart, subtotal, delivery fee, total, and ETA.",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "preview_order",
        "description": "Generate an order preview and 5-minute confirmation_id. Always call this and show it to the user before place_order.",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "place_order",
        "description": "Place order using confirmation_id from preview_order. Only call AFTER explicit user confirmation. For totals > ₹2000, confirm_high_value=true requires a second confirmation.",
        "parameters": {
            "type": "object",
            "properties": {
                "confirmation_id": {"type": "string"},
                "confirm_high_value": {"type": "boolean"},
            },
            "required": ["confirmation_id"],
        },
    },
    {
        "name": "track_order",
        "description": "Track live status of an existing order by order_id.",
        "parameters": {
            "type": "object",
            "properties": {"order_id": {"type": "string"}},
            "required": ["order_id"],
        },
    },
    {
        "name": "cancel_order",
        "description": "Cancel an order if it is still PLACED or ACCEPTED.",
        "parameters": {
            "type": "object",
            "properties": {"order_id": {"type": "string"}},
            "required": ["order_id"],
        },
    },
]


def execute_tool(user: dict[str, Any], name: str, args: dict[str, Any]) -> dict[str, Any]:
    try:
        if name == "search_restaurants":
            return commerce_service.search_restaurants(user, **args)
        if name == "get_menu":
            return commerce_service.get_menu(user, **args)
        if name == "add_to_cart":
            return commerce_service.add_to_cart(user, **args)
        if name == "update_cart_item":
            return commerce_service.update_cart_item(user, **args)
        if name == "view_cart":
            return commerce_service.view_cart(user)
        if name == "preview_order":
            return commerce_service.preview_order(user)
        if name == "place_order":
            return commerce_service.place_order(user, **args)
        if name == "track_order":
            return commerce_service.track_order(user, **args)
        if name == "cancel_order":
            return commerce_service.cancel_order(user, **args)
        return {"ok": False, "error": "UNKNOWN_TOOL", "message": f"Unknown tool: {name}"}
    except GuardrailError as exc:
        return {"ok": False, **exc.to_dict()}
    except Exception as exc:
        return {"ok": False, "error": "TOOL_ERROR", "message": str(exc)}


def load_chat_history(user_id: str, session_id: str = "default", limit: int = 20) -> list[dict[str, Any]]:
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT role, content, tool_trace, created_at
                FROM chat_messages
                WHERE user_id = %s AND session_id = %s
                ORDER BY created_at DESC
                LIMIT %s
                """,
                (user_id, session_id, limit),
            )
            rows = cur.fetchall()
    rows.reverse()
    return [
        {
            "role": r["role"],
            "content": r["content"],
            "tool_trace": r.get("tool_trace") or [],
            "created_at": r["created_at"].isoformat() if hasattr(r["created_at"], "isoformat") else str(r["created_at"]),
        }
        for r in rows
    ]


def save_chat_message(
    user_id: str,
    session_id: str,
    role: str,
    content: str,
    tool_trace: list[dict[str, Any]] | None = None,
) -> None:
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO chat_messages (user_id, session_id, role, content, tool_trace)
                VALUES (%s, %s, %s, %s, %s::jsonb)
                """,
                (user_id, session_id, role, content, json.dumps(tool_trace or [])),
            )


def clear_chat_history(user_id: str, session_id: str = "default") -> None:
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "DELETE FROM chat_messages WHERE user_id = %s AND session_id = %s",
                (user_id, session_id),
            )


def _select_provider(preferred: str | None = None) -> str:
    env_choice = (preferred or os.getenv("LLM_PROVIDER", "")).strip().lower()
    if env_choice == "nvidia":
        return "nvidia"
    if env_choice == "gemini":
        if _gemini_in_cooldown() and _nvidia_available():
            return "nvidia"
        return "gemini"
    if os.getenv("GOOGLE_API_KEY", "").strip() and not _gemini_in_cooldown():
        return "gemini"
    if os.getenv("NVIDIA_API_KEY", "").strip():
        return "nvidia"
    return "gemini"


def _fallback_summary(user: dict[str, Any], tool_trace: list[dict[str, Any]]) -> str:
    """Friendly, specific summary when the LLM loop ends without a final text.

    Deterministic (no extra LLM call): summarises the placed order or the
    current cart from this turn's tool trace so the user never sees a
    generic placeholder line.
    """
    placed_ids = [
        t["result"]["id"]
        for t in tool_trace
        if t.get("name") == "place_order" and isinstance(t.get("result"), dict) and t["result"].get("id")
    ]
    if placed_ids:
        return f"Your order {placed_ids[-1]} is placed! Track it live in the orders panel, or ask me for a status update."

    try:
        cart = commerce_service.view_cart(user)
    except Exception:
        cart = None
    if cart and not cart.get("empty"):
        items_text = ", ".join(f"{i['quantity']}x {i['name']}" for i in cart["items"])
        return (
            f"I've set up your cart above: {items_text} from {cart.get('restaurant_name')} — "
            f"total ₹{cart['total']} (incl. ₹{cart['delivery_fee']} delivery), ETA ~{cart['eta_minutes']} min "
            f"to {cart.get('delivery_address') or user.get('address', 'your saved address')}. "
            'Say "yes confirm" and I\'ll preview and place it, or tell me any changes.'
        )

    if tool_trace:
        names = ", ".join(t["name"] for t in tool_trace)
        return f"I've checked a few options for you ({names}) — tell me which dish or cuisine you'd like and I'll add it to your cart."

    return "I couldn't put together a recommendation just yet — try telling me a cuisine, a spice level, or a budget (e.g. \"spicy veg under ₹300\")."


def _run_genie_turn_inner(
    user: dict[str, Any],
    message: str,
    *,
    session_id: str = "default",
    persist: bool = True,
    provider: str | None = None,
) -> Iterator[dict[str, Any]]:
    """One provider's turn. Generator yielding structured SSE/eval events."""
    start_t = time.perf_counter()
    active_provider = _select_provider(provider)
    usuals = commerce_service.get_user_usuals(user, limit=3)
    system_prompt = build_system_prompt(user, usuals=usuals)

    history = load_chat_history(user["id"], session_id=session_id, limit=14) if persist else []
    if persist:
        save_chat_message(user["id"], session_id, "user", message)

    tool_trace: list[dict[str, Any]] = []
    total_in_tokens = 0
    total_out_tokens = 0
    final_text = ""

    if active_provider == "gemini":
        from google.genai import types

        contents: list[Any] = []
        for h in history:
            role = "user" if h["role"] == "user" else "model"
            # Include a compact hint of previous confirmation_ids / dish_ids from tool trace
            content_text = h["content"]
            if role == "model" and h.get("tool_trace"):
                summary_bits = []
                for tr in h["tool_trace"]:
                    if tr.get("name") == "preview_order" and isinstance(tr.get("result"), dict):
                        cid = tr["result"].get("confirmation_id")
                        if cid:
                            summary_bits.append(f"[previous preview confirmation_id={cid}, total={tr['result'].get('total')}, requires_high_value_ack={tr['result'].get('requires_high_value_ack')}]")
                if summary_bits:
                    content_text = content_text + "\n" + " ".join(summary_bits)
            contents.append(types.Content(role=role, parts=[types.Part.from_text(text=content_text)]))
        contents.append(types.Content(role="user", parts=[types.Part.from_text(text=message)]))

        for _ in range(MAX_TOOL_ROUNDS):
            llm_resp = call_gemini(
                system_prompt=system_prompt,
                contents=contents,
                tool_declarations=TOOL_DECLARATIONS,
            )
            total_in_tokens += llm_resp.input_tokens
            total_out_tokens += llm_resp.output_tokens

            if not llm_resp.tool_calls:
                final_text = llm_resp.text
                break

            contents.append(llm_resp.raw_model_content)
            response_parts: list[Any] = []

            for tc in llm_resp.tool_calls:
                yield {"event": "tool_start", "data": {"name": tc.name, "args": tc.args}}
                result = execute_tool(user, tc.name, tc.args)
                trace_entry = {"name": tc.name, "args": tc.args, "result": result}
                tool_trace.append(trace_entry)
                yield {"event": "tool_end", "data": trace_entry}

                if tc.name in {"add_to_cart", "update_cart_item", "view_cart", "place_order"}:
                    yield {"event": "cart_update", "data": commerce_service.view_cart(user)}
                if tc.name == "preview_order" and "confirmation_id" in result:
                    yield {"event": "preview", "data": result}
                if tc.name == "place_order" and result.get("id"):
                    yield {"event": "order_placed", "data": result}

                response_parts.append(
                    types.Part.from_function_response(name=tc.name, response=result)
                )

            contents.append(types.Content(role="user", parts=response_parts))
    else:
        messages: list[dict[str, Any]] = []
        for h in history:
            role = "user" if h["role"] == "user" else "assistant"
            messages.append({"role": role, "content": h["content"]})
        messages.append({"role": "user", "content": message})

        for _ in range(MAX_TOOL_ROUNDS):
            llm_resp = call_nvidia_nim(
                system_prompt=system_prompt,
                messages=messages,
                tool_declarations=TOOL_DECLARATIONS,
            )
            total_in_tokens += llm_resp.input_tokens
            total_out_tokens += llm_resp.output_tokens

            if not llm_resp.tool_calls:
                final_text = llm_resp.text
                break

            messages.append(llm_resp.raw_model_content)
            for tc in llm_resp.tool_calls:
                yield {"event": "tool_start", "data": {"name": tc.name, "args": tc.args}}
                result = execute_tool(user, tc.name, tc.args)
                trace_entry = {"name": tc.name, "args": tc.args, "result": result}
                tool_trace.append(trace_entry)
                yield {"event": "tool_end", "data": trace_entry}

                if tc.name in {"add_to_cart", "update_cart_item", "view_cart", "place_order"}:
                    yield {"event": "cart_update", "data": commerce_service.view_cart(user)}
                if tc.name == "preview_order" and "confirmation_id" in result:
                    yield {"event": "preview", "data": result}
                if tc.name == "place_order" and result.get("id"):
                    yield {"event": "order_placed", "data": result}

                messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": tc.id,
                        "content": json.dumps(result),
                    }
                )

    if not final_text and active_provider == "gemini":
        try:
            from google import genai
            from google.genai import types
            from twiggy_backend.config import get_settings

            settings = get_settings()
            client = genai.Client(api_key=settings.google_api_key)
            summary_prompt = (
                f"You ran out of tool steps answering the user's request: {message!r}. "
                f"Tool trace summary: {json.dumps(tool_trace[-4:])[:1800]}. "
                "Current cart: "
                f"{json.dumps(commerce_service.view_cart(user))}. "
                "Write a brief, helpful reply telling the user what you found or what wasn't available, "
                "suggest the closest safe next step (without violating diet/allergens), and if the order "
                "may exceed ₹2,000 remind them a second confirmation is required."
            )
            resp = client.models.generate_content(
                model=settings.gemini_model,
                contents=[types.Content(role="user", parts=[types.Part.from_text(text=summary_prompt)])],
                config=types.GenerateContentConfig(system_instruction=system_prompt, temperature=0.2),
            )
            if resp.candidates and resp.candidates[0].content.parts:
                final_text = "".join(
                    p.text for p in resp.candidates[0].content.parts if getattr(p, "text", None)
                ).strip()
        except Exception:
            pass

    if not final_text:
        final_text = _fallback_summary(user, tool_trace)

    if persist:
        save_chat_message(user["id"], session_id, "assistant", final_text, tool_trace=tool_trace)

    # Stream reply text in clean chunks for crisp UX (G1)
    chunk_size = 48
    for i in range(0, len(final_text), chunk_size):
        yield {"event": "text", "data": {"delta": final_text[i : i + chunk_size]}}

    latency_ms = round((time.perf_counter() - start_t) * 1000, 1)
    yield {
        "event": "done",
        "data": {
            "reply": final_text,
            "tool_trace": tool_trace,
            "tool_calls": len(tool_trace),
            "provider": active_provider,
            "input_tokens": total_in_tokens,
            "output_tokens": total_out_tokens,
            "latency_ms": latency_ms,
        },
    }


def run_genie_turn(
    user: dict[str, Any],
    message: str,
    *,
    session_id: str = "default",
    persist: bool = True,
    provider: str | None = None,
) -> Iterator[dict[str, Any]]:
    """Public entry point: Gemini turn with automatic NVIDIA NIM fallback.

    On a Gemini quota/transient failure **before any event has been
    emitted** (i.e. the first LLM call failed, so no tool has run yet),
    the turn is retried transparently on NVIDIA and Gemini enters a
    10-minute cooldown for following turns. If the failure happens after
    tools already ran, it propagates (sanitized by the router) rather
    than risking duplicate tool execution.
    """
    global _GEMINI_COOLDOWN_UNTIL
    active = _select_provider(provider)
    yielded = 0
    try:
        for ev in _run_genie_turn_inner(user, message, session_id=session_id, persist=persist, provider=provider):
            yielded += 1
            yield ev
    except Exception as exc:
        if active == "gemini" and _is_quota_error(exc) and _nvidia_available():
            _GEMINI_COOLDOWN_UNTIL = time.time() + _GEMINI_COOLDOWN_SECONDS
            if yielded == 0:
                yield from _run_genie_turn_inner(
                    user, message, session_id=session_id, persist=False, provider="nvidia"
                )
                return
        raise
