"""Normalizes form definitions into one canonical shape.

Forms on disk come in two shapes seen so far:
  - "fields[]" forms (e.g. census_form.json): type in
    {text, number, select, boolean, date}, select options as
    {value, label, aliases}.
  - "questions[]" forms (e.g. household_survey.json, health_survey_form.json):
    type in {text, long_text, number, number_range, single_select,
    multi_select, boolean, repeat_group}, options as plain strings, and an
    optional "show_if" condition.

normalize_form() converts either shape into one canonical shape so the
validator, LLM mapper, and form summary only ever need to handle:
  {form_id, title, fields: [...], grouped_fields: [...]}

Canonical field types: text, number, select, multi_select, boolean, date.
"repeat_group" questions are not voice-mappable yet; they are kept out of
"fields" and listed separately in "grouped_fields" for display only.

Every number/number_range field must declare a "unit" in the source form
(e.g. "minutes", "INR", "kg"), or "count" if it is a plain tally with no
physical unit (e.g. household size). A number field with no unit at all is a
form-authoring error — normalize_form() raises rather than silently loading
a question whose answer's meaning (hours? days? litres?) is ambiguous.

"long_text" questions are always marked translate=True (free-text descriptions,
translated to English rather than transliterated). A plain "text" field can opt
into the same behaviour by setting "translate": true in the source form — use
this for common-noun values (e.g. mother tongue, occupation) that should be
translated, as opposed to proper nouns like names or addresses, which stay
transliteration-only by omitting the flag.
"""
from __future__ import annotations

_TYPE_MAP = {
    "text": "text",
    "long_text": "text",
    "number": "number",
    "number_range": "number",
    "select": "select",
    "single_select": "select",
    "multi_select": "multi_select",
    "boolean": "boolean",
    "date": "date",
}


def _normalize_options(options: list) -> list[dict]:
    normalized = []
    for opt in options:
        if isinstance(opt, str):
            normalized.append({"value": opt, "label": opt})
        else:
            normalized.append(opt)
    return normalized


def _normalize_field(raw: dict, form_id: str) -> dict:
    kind = _TYPE_MAP[raw["type"]]
    field = {
        "id": raw["id"],
        "label": raw["label"],
        "type": kind,
        "required": raw.get("required", False),
    }
    if raw.get("aliases"):
        field["aliases"] = raw["aliases"]
    if raw.get("section"):
        field["section"] = raw["section"]
    if raw.get("show_if"):
        field["show_if"] = raw["show_if"]
    if "min" in raw:
        field["min"] = raw["min"]
    if "max" in raw:
        field["max"] = raw["max"]
    if kind == "number":
        unit = raw.get("unit")
        if not unit:
            raise ValueError(
                f"Form '{form_id}' field '{raw['id']}' is numeric but has no 'unit'. "
                "Add a unit (e.g. 'minutes', 'INR', 'kg'), or 'count' if it is a plain tally."
            )
        field["unit"] = unit
    if "max_length" in raw:
        field["max_length"] = raw["max_length"]
    if "titlecase" in raw:
        field["titlecase"] = raw["titlecase"]
    if "integer" in raw:
        field["integer"] = raw["integer"]
    if kind == "text" and (raw["type"] == "long_text" or raw.get("translate")):
        field["translate"] = True
    if kind in ("select", "multi_select") and raw.get("options"):
        field["options"] = _normalize_options(raw["options"])
    return field


def normalize_form(raw: dict) -> dict:
    """Return the canonical {form_id, title, fields, grouped_fields} shape."""
    form_id = raw.get("form_id", "unknown_form")
    title = raw.get("title", form_id)

    if "fields" in raw:
        source = raw["fields"]
    elif "questions" in raw:
        source = raw["questions"]
    else:
        raise ValueError(f"Form '{form_id}' has neither 'fields' nor 'questions'")

    fields: list[dict] = []
    grouped_fields: list[dict] = []
    for raw_field in source:
        if raw_field["type"] == "repeat_group":
            grouped_fields.append(
                {
                    "id": raw_field["id"],
                    "label": raw_field["label"],
                    "member_fields": [sub["label"] for sub in raw_field.get("fields", [])],
                }
            )
            continue
        fields.append(_normalize_field(raw_field, form_id))

    return {"form_id": form_id, "title": title, "fields": fields, "grouped_fields": grouped_fields}


def form_from_template(fields: list[dict], form_id: str = "vanisurvey_template") -> dict:
    """Build the canonical form shape from VaniSurvey template fields.

    VaniSurvey types map as: text -> text; summary -> text (translated to English);
    enum -> select (synonyms become aliases); amount -> select over bucket labels;
    number -> integer number counted in "count"; date -> date.
    """
    canonical: list[dict] = []
    for f in fields:
        kind = f["type"]
        field: dict = {"id": f["key"], "label": f["label"], "required": False}
        if kind in ("text", "date"):
            field["type"] = kind
        elif kind == "summary":
            field["type"] = "text"
            field["translate"] = True
        elif kind == "number":
            field.update(type="number", unit="count", integer=True)
            if f.get("min") is not None:
                field["min"] = f["min"]
            if f.get("max") is not None:
                field["max"] = f["max"]
        elif kind in ("enum", "amount"):
            options = f.get("options") or {}
            values = list(options)
            if kind == "amount" and f.get("buckets"):
                values = list(f["buckets"])
            if not values:
                raise ValueError(f"Field '{f['key']}' has no options")
            field["type"] = "select"
            field["options"] = [
                {"value": v, "label": v, **({"aliases": options[v]} if options.get(v) else {})}
                for v in values
            ]
        else:
            raise ValueError(f"Unsupported field type '{kind}' on '{f['key']}'")
        canonical.append(field)
    return {"form_id": form_id, "title": form_id, "fields": canonical, "grouped_fields": []}


def _format_condition_value(value: object) -> str:
    if isinstance(value, bool):
        return "yes" if value else "no"
    return str(value)


def _conditional_note(field: dict, fields_by_id: dict[str, dict]) -> str | None:
    show_if = field.get("show_if")
    if not show_if:
        return None
    trigger = fields_by_id.get(show_if.get("question"))
    trigger_label = trigger["label"] if trigger else show_if.get("question")
    expected = _format_condition_value(show_if.get("equals"))
    return f"Only applies if \"{trigger_label}\" is {expected}"


def build_summary(form: dict) -> dict:
    """Human-readable summary of every question so the respondent knows what to answer."""
    fields_by_id = {f["id"]: f for f in form["fields"]}
    questions = []
    for field in form["fields"]:
        item = {
            "label": field["label"],
            "required": field["required"],
            "type": field["type"],
        }
        if field.get("options"):
            item["options"] = [o["label"] for o in field["options"]]
        if field.get("unit"):
            item["unit"] = field["unit"]
        if field.get("translate"):
            item["translate"] = True
        note = _conditional_note(field, fields_by_id)
        if note:
            item["conditional_note"] = note
        questions.append(item)

    grouped = [
        {"label": g["label"], "member_fields": g["member_fields"]}
        for g in form.get("grouped_fields", [])
    ]

    return {
        "form_id": form["form_id"],
        "title": form["title"],
        "questions": questions,
        "grouped_questions": grouped,
    }
