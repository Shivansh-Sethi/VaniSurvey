"""Centralised settings, read once from the environment."""
from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
load_dotenv(PROJECT_ROOT / ".env")


class Settings:
    form_path: Path = PROJECT_ROOT / "data" / "census_form.json"
    sarvam_api_key: str = os.getenv("SARVAM_API_KEY", "")
    sarvam_model: str = os.getenv("SARVAM_MODEL", "sarvam-105b")
    cors_origins: list[str] = os.getenv("CORS_ORIGINS", "http://localhost:3000").split(",")
    request_timeout_seconds: float = float(os.getenv("LLM_TIMEOUT", "60"))


@lru_cache
def get_settings() -> Settings:
    return Settings()
