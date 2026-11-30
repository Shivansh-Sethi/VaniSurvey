"""HTTP routes for the census voice mapping service."""
from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException

from app.api.schemas import ExtractRequest, MapRequest, TranslateRequest
from app.core.config import get_settings
from app.services.form_schema import build_summary, form_from_template
from app.services.llm_mapper import SarvamMapper
from app.services.pipeline import load_form, map_transcript
from app.services.translator import get_text_client, to_english

log = logging.getLogger("census")
router = APIRouter()

FORM = load_form()
_mapper: SarvamMapper | None = None


def get_mapper() -> SarvamMapper:
    global _mapper
    if _mapper is None:
        _mapper = SarvamMapper()
    return _mapper


@router.get("/health")
def health() -> dict:
    return {"ok": True, "sarvam_configured": bool(get_settings().sarvam_api_key.strip())}


@router.get("/api/form")
def get_form() -> dict:
    return FORM


@router.get("/api/form/summary")
def get_form_summary() -> dict:
    return build_summary(FORM)


CONFIDENCE = {"valid": 0.9, "needs_review": 0.6}


def to_vanisurvey_result(mapped: dict) -> dict:
    """Convert map_transcript output into the {values, issues, unmatched} shape the frontend expects."""
    values: dict[str, dict] = {}
    issues: list[str] = []
    for entry in mapped["fields"]:
        if entry["status"] == "invalid":
            if not str(entry.get("spoken_text") or "").strip() and entry["message"] == "No value heard":
                continue  # the model listed a question nobody answered; not worth telling the worker
            issues.append(f"{entry['label']}: {entry['message']}")
            continue
        values[entry["field_id"]] = {"value": entry["value"], "confidence": CONFIDENCE[entry["status"]]}
        if entry["status"] == "needs_review" and entry.get("message"):
            issues.append(f"{entry['label']}: {entry['message'].strip()}")
    return {"values": values, "issues": issues, "unmatched": mapped.get("unmatched", [])}


@router.post("/api/extract")
def extract_endpoint(req: ExtractRequest, mapper: SarvamMapper = Depends(get_mapper)) -> dict:
    transcript = req.transcript.strip()
    if not transcript:
        raise HTTPException(422, "Transcript is empty")
    try:
        form = form_from_template([f.model_dump() for f in req.fields])
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from None
    try:
        return to_vanisurvey_result(map_transcript(transcript, form, mapper))
    except Exception:
        log.exception("Extraction failed")
        raise HTTPException(502, "Could not extract answers. Please try again.") from None


@router.post("/api/translate")
def translate_endpoint(req: TranslateRequest, client=Depends(get_text_client)) -> dict:
    text = req.text.strip()
    if not text:
        raise HTTPException(422, "Text is empty")
    try:
        return {"text": to_english(text, req.mode, client)}
    except Exception:
        log.exception("Translation failed")
        raise HTTPException(502, "Could not convert the text to English. Please try again.") from None


@router.post("/api/map")
def map_endpoint(req: MapRequest, mapper: SarvamMapper = Depends(get_mapper)) -> dict:
    transcript = req.transcript.strip()
    if not transcript:
        raise HTTPException(422, "Transcript is empty")
    try:
        return map_transcript(transcript, FORM, mapper)
    except Exception:
        log.exception("Mapping failed")
        raise HTTPException(502, "Could not map the transcript. Please try again.") from None
