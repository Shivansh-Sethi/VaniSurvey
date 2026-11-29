"""Converts one dictated answer to English with Sarvam's text APIs (no chat model, no extraction).

  translate:      meaning into English (free text, numbers)
  transliterate:  same words in English letters (names and other proper nouns)
"""
from __future__ import annotations

import re
from functools import lru_cache
from typing import Any, Literal

from app.core.config import get_settings

Mode = Literal["translate", "transliterate"]

# Arabic script and the Indic blocks (Devanagari through Sinhala). U+0964/0965 (danda) are punctuation.
NON_ENGLISH_SCRIPT = re.compile(r"[؀-ۿऀ-ॣ०-෿]")


@lru_cache
def get_text_client() -> Any:
    from sarvamai import SarvamAI  # imported lazily so tests run without the SDK

    settings = get_settings()
    return SarvamAI(api_subscription_key=settings.sarvam_api_key, timeout=settings.request_timeout_seconds).text


def to_english(text: str, mode: Mode, client: Any) -> str:
    """Return `text` in English, or raise RuntimeError if the service did not produce English."""
    if mode == "transliterate":
        response = client.transliterate(input=text, source_language_code="auto", target_language_code="en-IN")
        result = response.transliterated_text
    else:
        response = client.translate(
            input=text, source_language_code="auto", target_language_code="en-IN",
            model="mayura:v1", numerals_format="international",
        )
        result = response.translated_text
    result = (result or "").replace("।", ".").strip()
    if not result or NON_ENGLISH_SCRIPT.search(result):
        raise RuntimeError("Text was not converted to English")
    return result
