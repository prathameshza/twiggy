from __future__ import annotations

import contextlib
from typing import AsyncIterator

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from twiggy_backend.config import get_settings
from twiggy_backend.mcp_server.server import build_mcp_asgi_app, mcp
from twiggy_backend.routers import auth, cart, chat, eval_auth, orders, restaurants

settings = get_settings()
mcp_app = build_mcp_asgi_app()


@contextlib.asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    async with mcp.session_manager.run():
        yield


app = FastAPI(
    title="Twiggy Genie API",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins + ["https://*.vercel.app"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Mcp-Session-Id"],
)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "twiggy-genie"}


# REST routers
app.include_router(eval_auth.router)
app.include_router(auth.router)
app.include_router(restaurants.router)
app.include_router(cart.router)
app.include_router(orders.router)
app.include_router(chat.router)

# Mount MCP app LAST so /api/* matches first and POST /mcp has NO trailing-slash redirect
app.mount("/", mcp_app)
