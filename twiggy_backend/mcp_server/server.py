from __future__ import annotations

import contextvars
import json
import os
from typing import Any

from fastapi import HTTPException
from mcp.server import MCPServer
from mcp.server.transport_security import TransportSecuritySettings
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from twiggy_backend.services.auth_service import decode_token_to_user

# Per-request authenticated user injected by MCPAuthMiddleware
current_mcp_user: contextvars.ContextVar[dict[str, Any] | None] = contextvars.ContextVar(
    "current_mcp_user", default=None
)

# mcp 2.4.0: transport options (stateless_http, json_response, transport_security)
# belong on streamable_http_app(), NOT on MCPServer(...).
mcp = MCPServer("Twiggy Genie", version="1.0.0")


def get_mcp_user() -> dict[str, Any]:
    user = current_mcp_user.get()
    if not user:
        raise RuntimeError("Unauthenticated MCP tool invocation.")
    return user


class MCPAuthMiddleware:
    """ASGI middleware enforcing Authorization: Bearer <token> on /mcp."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")
        method = scope.get("method", "GET")

        # Only guard /mcp (let CORS preflight OPTIONS pass through)
        if not path.startswith("/mcp") or method == "OPTIONS":
            await self.app(scope, receive, send)
            return

        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope.get("headers", [])}
        auth_header = headers.get("authorization", "")

        if not auth_header.lower().startswith("bearer "):
            resp = JSONResponse(
                {"error": "UNAUTHORIZED", "message": "Missing Authorization: Bearer <token> header."},
                status_code=401,
                headers={"WWW-Authenticate": "Bearer"},
            )
            await resp(scope, receive, send)
            return

        token = auth_header.split(" ", 1)[1].strip()
        try:
            user = decode_token_to_user(token)
        except HTTPException as exc:
            resp = JSONResponse(
                {"error": "UNAUTHORIZED", "message": str(exc.detail)},
                status_code=401,
                headers={"WWW-Authenticate": "Bearer"},
            )
            await resp(scope, receive, send)
            return

        ctx_token = current_mcp_user.set(user)
        try:
            await self.app(scope, receive, send)
        finally:
            current_mcp_user.reset(ctx_token)


def build_mcp_asgi_app() -> ASGIApp:
    # Register tools before building the Starlette app
    import twiggy_backend.mcp_server.tools  # noqa: F401

    allowed_hosts_env = os.getenv("MCP_ALLOWED_HOSTS", "").strip()
    if allowed_hosts_env:
        allowed_hosts = [h.strip() for h in allowed_hosts_env.split(",") if h.strip()]
        transport_security = TransportSecuritySettings(
            enable_dns_rebinding_protection=True,
            allowed_hosts=allowed_hosts,
        )
    else:
        # Safe behind Vercel/proxy when every /mcp request requires a Bearer JWT
        transport_security = TransportSecuritySettings(
            enable_dns_rebinding_protection=False,
        )

    starlette_app = mcp.streamable_http_app(
        stateless_http=True,
        json_response=True,
        transport_security=transport_security,
    )
    return MCPAuthMiddleware(starlette_app)
