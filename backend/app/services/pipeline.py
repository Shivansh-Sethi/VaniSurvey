"""Pipeline: transcript -> LLM extraction -> deterministic validation."""
from __future__ import annotations

import json
from datetime import date
from pathlib import Path

from app.core.config import get_settings
from app.services.form_schema import normalize_form
from app.services.llm_mapper import LLMClient
from app.services.validator import validate_all


def load_form(path: Path | None = None) -> dict:
    path = path or get_settings().form_path
    with open(path, encoding="utf-8") as fh:
        raw = json.load(fh)
    return normalize_form(raw)


def map_transcript(transcript: str, form: dict, llm: LLMClient, today: date | None = None) -> dict:
    extracted = llm.extract(transcript, form)
    validated = validate_all(form, extracted["answers"], today)
    return {
        "form_id": form["form_id"],
        "transcript": transcript,
        **validated,
        "unmatched": extracted["unmatched"],
    }
