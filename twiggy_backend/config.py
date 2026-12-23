from __future__ import annotations

import os
from functools import lru_cache

from dotenv import load_dotenv

load_dotenv()


class Settings:
    database_url: str
    jwt_secret: str
    jwt_algorithm: str
    jwt_expire_hours: int
    google_api_key: str
    gemini_model: str
    live_transcribe_model: str
    nvidia_api_key: str
    nvidia_base_url: str
    nvidia_model: str
    allowed_origins: list[str]
    env: str

    def __init__(self) -> None:
        self.database_url = os.getenv("DATABASE_URL", "").strip()
        self.jwt_secret = os.getenv("JWT_SECRET", "dev-insecure-secret-change-in-prod").strip()
        self.jwt_algorithm = os.getenv("JWT_ALGORITHM", "HS256").strip()
        self.jwt_expire_hours = int(os.getenv("JWT_EXPIRE_HOURS", "168"))
        self.google_api_key = os.getenv("GOOGLE_API_KEY", "").strip()
        self.gemini_model = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip()
        self.live_transcribe_model = os.getenv("GEMINI_LIVE_TRANSCRIBE_MODEL", "gemini-transcribe-live-1").strip()
        self.nvidia_api_key = os.getenv("NVIDIA_API_KEY", "").strip()
        self.nvidia_base_url = os.getenv("NVIDIA_BASE_URL", "https://integrate.api.nvidia.com/v1").strip()
        self.nvidia_model = os.getenv("NVIDIA_MODEL", "nvidia/nemotron-3.5-super-vl-120b-a12b").strip()
        raw_origins = os.getenv("ALLOWED_ORIGINS", "http://localhost:5173")
        self.allowed_origins = [o.strip() for o in raw_origins.split(",") if o.strip()]
        self.env = os.getenv("ENV", "development").strip()


@lru_cache
def get_settings() -> Settings:
    return Settings()
