"""Deterministic validation of LLM-extracted answers against the form definition.

The LLM output is never trusted: every value is re-checked here, using a
Pydantic model built dynamically from each field's definition (type, options,
ranges, lengths), against the field's type, options, ranges and lengths.
"""
from __future__ import annotations

import json
import re
from datetime import date
from functools import lru_cache
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

TRUE_WORDS = {"yes", "y", "true", "1", "haan", "ha", "available"}
FALSE_WORDS = {"no", "n", "false", "0", "nahi", "nahin", "not available"}


class FieldError(ValueError):
    """Raised when a value does not satisfy its field definition."""


def _norm(text: str) -> str:
    return re.sub(r"[\s_\-]+", " ", str(text).strip().lower())


def _build_text_model(field: dict) -> type[BaseModel]:
    max_len = field.get("max_length")
    titlecase = bool(field.get("titlecase"))

    class TextAnswer(BaseModel):
        model_config = ConfigDict(str_strip_whitespace=True)
        value: Annotated[str, Field(min_length=1, max_length=max_len or None)]

        @field_validator("value", mode="before")
        @classmethod
        def _collapse_whitespace(cls, v: str) -> str:
            return re.sub(r"\s+", " ", str(v)).strip()

        @field_validator("value")
        @classmethod
        def _titlecase(cls, v: str) -> str:
            return v.title() if titlecase else v

    TextAnswer.model_rebuild(_types_namespace={"max_len": max_len})
    return TextAnswer


def _build_number_model(field: dict) -> type[BaseModel]:
    is_integer = field.get("integer", True)
    min_ = field.get("min")
    max_ = field.get("max")
    number_type = int if is_integer else float

    class NumberAnswer(BaseModel):
        value: Annotated[number_type, Field(ge=min_ if min_ is not None else None, le=max_ if max_ is not None else None)]

        @field_validator("value", mode="before")
        @classmethod
        def _parse_numeric(cls, v: Any) -> float:
            cleaned = str(v).replace(",", "").strip()
            try:
                number = float(cleaned)
            except ValueError:
                raise ValueError(f"'{v}' is not a number") from None
            if is_integer and number != int(number):
                raise ValueError("Must be a whole number")
            return number

    NumberAnswer.model_rebuild(_types_namespace={"number_type": number_type, "min_": min_, "max_": max_})
    return NumberAnswer


def _build_select_model(field: dict) -> type[BaseModel]:
    options = field["options"]
    alias_to_value = {}
    for opt in options:
        for name in (opt["value"], opt["label"], *opt.get("aliases", [])):
            alias_to_value[_norm(name)] = opt["value"]
    allowed_values = tuple(o["value"] for o in options)

    class SelectAnswer(BaseModel):
        value: Literal[allowed_values]

        @field_validator("value", mode="before")
        @classmethod
        def _resolve_alias(cls, v: Any) -> str:
            resolved = alias_to_value.get(_norm(v))
            if resolved is None:
                allowed = ", ".join(allowed_values)
                raise ValueError(f"'{v}' is not a valid option (allowed: {allowed})")
            return resolved

    return SelectAnswer


def _build_multi_select_model(field: dict) -> type[BaseModel]:
    options = field["options"]
    alias_to_value = {}
    for opt in options:
        for name in (opt["value"], opt["label"], *opt.get("aliases", [])):
            alias_to_value[_norm(name)] = opt["value"]
    allowed_values = tuple(o["value"] for o in options)

    class MultiSelectAnswer(BaseModel):
        value: list[Literal[allowed_values]]

        @field_validator("value", mode="before")
        @classmethod
        def _resolve_aliases(cls, v: Any) -> list[str]:
            raw_items = v if isinstance(v, list) else re.split(r",|;| and ", str(v))
            resolved = []
            for item in raw_items:
                item = str(item).strip()
                if not item:
                    continue
                match = alias_to_value.get(_norm(item))
                if match is None:
                    allowed = ", ".join(allowed_values)
                    raise ValueError(f"'{item}' is not a valid option (allowed: {allowed})")
                if match not in resolved:
                    resolved.append(match)
            if not resolved:
                raise ValueError("No valid options found")
            return resolved

    return MultiSelectAnswer


def _build_boolean_model(field: dict) -> type[BaseModel]:
    class BooleanAnswer(BaseModel):
        value: bool

        @field_validator("value", mode="before")
        @classmethod
        def _parse_boolean(cls, v: Any) -> bool:
            target = _norm(v)
            if target in TRUE_WORDS:
                return True
            if target in FALSE_WORDS:
                return False
            raise ValueError(f"'{v}' is not yes or no")

    return BooleanAnswer


def _build_date_model(field: dict, today: date) -> type[BaseModel]:
    class DateAnswer(BaseModel):
        value: date

        @field_validator("value", mode="before")
        @classmethod
        def _parse_date(cls, v: Any) -> str:
            raw = str(v).strip()
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", raw):
                raise ValueError("Date must be a real date in YYYY-MM-DD format")
            return raw

        @field_validator("value")
        @classmethod
        def _check_range(cls, v: date) -> date:
            if v > today:
                raise ValueError("Date is in the future")
            if v.year < 1900:
                raise ValueError("Date is before 1900")
            return v

    return DateAnswer


_BUILDERS = {
    "text": _build_text_model,
    "number": _build_number_model,
    "select": _build_select_model,
    "multi_select": _build_multi_select_model,
    "boolean": _build_boolean_model,
}


@lru_cache(maxsize=None)
def _answer_model_cached(field_id: str, field_json: str, today: date) -> type[BaseModel]:
    field = json.loads(field_json)
    if field["type"] == "date":
        return _build_date_model(field, today)
    return _BUILDERS[field["type"]](field)


def _answer_model(field: dict, today: date) -> type[BaseModel]:
    return _answer_model_cached(field["id"], json.dumps(field, sort_keys=True), today)


def validate_field(field: dict, raw: Any, today: date | None = None) -> Any:
    """Return the cleaned value or raise FieldError."""
    today = today or date.today()
    if raw is None or str(raw).strip() == "":
        raise FieldError("No value heard")
    kind = field["type"]
    if kind not in _BUILDERS and kind != "date":
        raise FieldError(f"Unsupported field type '{kind}'")
    model = _answer_model(field, today)
    try:
        instance = model.model_validate({"value": raw})
    except ValidationError as exc:
        raise FieldError(exc.errors()[0]["msg"]) from None
    value = instance.value
    if isinstance(value, date):
        return value.isoformat()
    return value


def _age_from_dob(dob: str, today: date) -> int:
    born = date.fromisoformat(dob)
    return today.year - born.year - ((today.month, today.day) < (born.month, born.day))


def validate_all(form: dict, answers: list[dict], today: date | None = None) -> dict:
    """Validate extracted answers.

    `answers` items look like {"field_id", "spoken_text", "value"}.
    Returns per-field results plus unknown ids and missing required fields.
    """
    today = today or date.today()
    fields = {f["id"]: f for f in form["fields"]}
    results: dict[str, dict] = {}
    unknown: list[dict] = []

    for ans in answers:
        field = fields.get(ans.get("field_id"))
        if field is None:
            unknown.append(ans)
            continue
        entry = {
            "field_id": field["id"],
            "label": field["label"],
            "spoken_text": ans.get("spoken_text", ""),
            "value": None,
            "status": "valid",
            "message": None,
        }
        if field.get("unit"):
            entry["unit"] = field["unit"]
        try:
            entry["value"] = validate_field(field, ans.get("value"), today)
        except FieldError as exc:
            entry["status"] = "invalid"
            entry["message"] = str(exc)
        previous = results.get(field["id"])
        if previous and previous["spoken_text"] != entry["spoken_text"]:
            entry["message"] = (entry["message"] or "") + " Mentioned more than once; last value kept."
            if entry["status"] == "valid":
                entry["status"] = "needs_review"
        results[field["id"]] = entry

    dob, age = results.get("date_of_birth"), results.get("age")
    if dob and age and dob["status"] == "valid" and age["status"] == "valid":
        expected = _age_from_dob(dob["value"], today)
        if abs(expected - age["value"]) > 1:
            msg = f"Age {age['value']} does not match date of birth (about {expected})"
            for e in (dob, age):
                e["status"] = "needs_review"
                e["message"] = msg

    missing = [
        {"field_id": f["id"], "label": f["label"]}
        for f in form["fields"]
        if f.get("required") and results.get(f["id"], {}).get("status") not in ("valid", "needs_review")
    ]
    ordered = [results[f["id"]] for f in form["fields"] if f["id"] in results]
    return {"fields": ordered, "unknown_fields": unknown, "missing_required": missing}
