from __future__ import annotations

import json
import time
from dataclasses import dataclass, field
from typing import Any

from twiggy_backend.config import get_settings


@dataclass
class ToolCall:
    id: str
    name: str
    args: dict[str, Any]


@dataclass
class LLMResponse:
    text: str = ""
    tool_calls: list[ToolCall] = field(default_factory=list)
    provider: str = "gemini"
    model: str = ""
    input_tokens: int = 0
    output_tokens: int = 0
    raw_model_content: Any = None


def call_gemini(
    *,
    system_prompt: str,
    contents: list[Any],
    tool_declarations: list[dict[str, Any]],
    model: str | None = None,
    max_retries: int = 3,
) -> LLMResponse:
    from google import genai
    from google.genai import types

    settings = get_settings()
    if not settings.google_api_key:
        raise RuntimeError("GOOGLE_API_KEY is not configured.")

    model_name = model or settings.gemini_model
    client = genai.Client(api_key=settings.google_api_key)

    func_decls = [
        types.FunctionDeclaration(
            name=t["name"],
            description=t["description"],
            parameters_json_schema=t["parameters"],
        )
        for t in tool_declarations
    ]
    config = types.GenerateContentConfig(
        system_instruction=system_prompt,
        tools=[types.Tool(function_declarations=func_decls)],
        temperature=0.2,
    )

    last_exc: Exception | None = None
    for attempt in range(max_retries):
        try:
            resp = client.models.generate_content(
                model=model_name,
                contents=contents,
                config=config,
            )
            break
        except Exception as exc:
            last_exc = exc
            msg = str(exc).lower()
            transient = any(code in msg for code in ("429", "503", "500", "resource_exhausted", "service unavailable"))
            daily_quota = "per day" in msg or "perday" in msg
            if transient and not daily_quota and attempt < max_retries - 1:
                time.sleep(2.0 * (2**attempt))
                continue
            raise
    else:
        assert last_exc is not None
        raise last_exc

    text_parts: list[str] = []
    tool_calls: list[ToolCall] = []
    raw_content = None

    if resp.candidates:
        raw_content = resp.candidates[0].content
        for idx, part in enumerate(raw_content.parts or []):
            if getattr(part, "text", None):
                text_parts.append(part.text)
            fc = getattr(part, "function_call", None)
            if fc and getattr(fc, "name", None):
                tool_calls.append(
                    ToolCall(
                        id=f"call_{idx}_{fc.name}",
                        name=fc.name,
                        args=dict(fc.args or {}),
                    )
                )

    usage = getattr(resp, "usage_metadata", None)
    return LLMResponse(
        text="".join(text_parts).strip(),
        tool_calls=tool_calls,
        provider="gemini",
        model=model_name,
        input_tokens=int(getattr(usage, "prompt_token_count", 0) or 0),
        output_tokens=int(getattr(usage, "candidates_token_count", 0) or 0),
        raw_model_content=raw_content,
    )


def call_nvidia_nim(
    *,
    system_prompt: str,
    messages: list[dict[str, Any]],
    tool_declarations: list[dict[str, Any]],
    model: str | None = None,
) -> LLMResponse:
    from openai import OpenAI

    settings = get_settings()
    if not settings.nvidia_api_key:
        raise RuntimeError("NVIDIA_API_KEY is not configured.")

    model_name = model or settings.nvidia_model
    client = OpenAI(base_url=settings.nvidia_base_url, api_key=settings.nvidia_api_key)

    openai_tools = [
        {
            "type": "function",
            "function": {
                "name": t["name"],
                "description": t["description"],
                "parameters": t["parameters"],
            },
        }
        for t in tool_declarations
    ]

    full_messages = [{"role": "system", "content": system_prompt}, *messages]
    resp = client.chat.completions.create(
        model=model_name,
        messages=full_messages,
        tools=openai_tools,
        tool_choice="auto",
        temperature=0.2,
    )
    msg = resp.choices[0].message
    tool_calls: list[ToolCall] = []
    for tc in msg.tool_calls or []:
        try:
            args = json.loads(tc.function.arguments or "{}")
        except json.JSONDecodeError:
            args = {}
        tool_calls.append(ToolCall(id=tc.id, name=tc.function.name, args=args))

    usage = getattr(resp, "usage", None)
    return LLMResponse(
        text=(msg.content or "").strip(),
        tool_calls=tool_calls,
        provider="nvidia",
        model=model_name,
        input_tokens=int(getattr(usage, "prompt_tokens", 0) or 0),
        output_tokens=int(getattr(usage, "completion_tokens", 0) or 0),
        raw_model_content=msg.model_dump(exclude_none=True),
    )
