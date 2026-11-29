"""Pydantic request/response models for the API layer."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator


class MapRequest(BaseModel):
    transcript: str = Field(min_length=1, max_length=5000)


class TemplateField(BaseModel):
    """One field of a VaniSurvey template (src/config/templates.js)."""

    key: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_]+$")
    label: str = Field(min_length=1, max_length=200)
    type: Literal["text", "number", "enum", "amount", "summary", "date"]
    options: dict[str, list[str]] | None = None
    buckets: list[str] | None = Field(default=None, max_length=50)
    min: float | None = None
    max: float | None = None

    @field_validator("options")
    @classmethod
    def _limit_options(cls, v: dict[str, list[str]] | None) -> dict[str, list[str]] | None:
        if v is None:
            return v
        if len(v) > 50:
            raise ValueError("At most 50 options per field")
        if any(len(syn) > 50 for syn in v.values()):
            raise ValueError("At most 50 synonyms per option")
        return v


class ExtractRequest(BaseModel):
    transcript: str = Field(min_length=1, max_length=5000)
    fields: list[TemplateField] = Field(min_length=1, max_length=100)


class TranslateRequest(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    mode: Literal["translate", "transliterate"]
