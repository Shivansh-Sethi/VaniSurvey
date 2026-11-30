import unittest
from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.api.routes import get_mapper
from app.main import app
from app.services.form_schema import form_from_template

TEMPLATE = [
    {"key": "head_of_household_name", "label": "Head of household name", "type": "text"},
    {"key": "total_family_members", "label": "Total family members", "type": "number", "min": 1, "max": 30},
    {"key": "drinking_water_source", "label": "Drinking water source", "type": "enum",
     "options": {"Handpump": ["handpump", "chapakal"], "Well": ["kuan"]}},
    {"key": "monthly_income_bracket", "label": "Monthly income bracket", "type": "amount",
     "buckets": ["< ₹10,000", "₹10,000-₹25,000", "> ₹25,000"], "options": {"< ₹10,000": ["das hazaar se kam"]}},
    {"key": "active_health_or_welfare_need", "label": "Active health/welfare need", "type": "summary"},
]


class FakeLLM:
    def __init__(self, answers, unmatched=None):
        self.answers, self.unmatched = answers, unmatched or []
        self.form = None

    def extract(self, transcript, form):
        self.form = form
        return {"answers": self.answers, "unmatched": self.unmatched}


def a(fid, value, spoken=None):
    return {"field_id": fid, "spoken_text": spoken or str(value), "value": value}


class HealthEndpointTest(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def test_health_reports_only_whether_sarvam_is_configured(self):
        for api_key, expected in (("", False), ("configured", True)):
            with self.subTest(configured=expected), patch(
                "app.api.routes.get_settings",
                return_value=SimpleNamespace(sarvam_api_key=api_key),
            ):
                response = self.client.get("/health")
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json(), {"ok": True, "sarvam_configured": expected})


class FormFromTemplateTest(unittest.TestCase):
    def test_type_mapping(self):
        fields = {f["id"]: f for f in form_from_template(TEMPLATE)["fields"]}
        self.assertEqual(fields["head_of_household_name"]["type"], "text")
        self.assertNotIn("translate", fields["head_of_household_name"])
        self.assertEqual(fields["active_health_or_welfare_need"]["type"], "text")
        self.assertTrue(fields["active_health_or_welfare_need"]["translate"])
        num = fields["total_family_members"]
        self.assertEqual((num["type"], num["unit"], num["min"], num["max"]), ("number", "count", 1, 30))
        water = fields["drinking_water_source"]
        self.assertEqual(water["type"], "select")
        self.assertEqual(water["options"][0], {"value": "Handpump", "label": "Handpump", "aliases": ["handpump", "chapakal"]})
        income = fields["monthly_income_bracket"]
        self.assertEqual([o["value"] for o in income["options"]], ["< ₹10,000", "₹10,000-₹25,000", "> ₹25,000"])
        self.assertEqual(income["options"][0]["aliases"], ["das hazaar se kam"])

    def test_enum_without_options_rejected(self):
        with self.assertRaises(ValueError):
            form_from_template([{"key": "x", "label": "X", "type": "enum", "options": {}}])


class ExtractEndpointTest(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def tearDown(self):
        app.dependency_overrides.clear()

    def post(self, llm, transcript="ramesh kumar, paanch log, chapakal"):
        app.dependency_overrides[get_mapper] = lambda: llm
        return self.client.post("/api/extract", json={"transcript": transcript, "fields": TEMPLATE})

    def test_valid_answers_become_values(self):
        llm = FakeLLM([
            a("head_of_household_name", "Ramesh Kumar"),
            a("total_family_members", "5"),
            a("drinking_water_source", "chapakal"),
            a("monthly_income_bracket", "< ₹10,000"),
        ], unmatched=["kuch aur"])
        res = self.post(llm)
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["values"]["head_of_household_name"], {"value": "Ramesh Kumar", "confidence": 0.9})
        self.assertEqual(body["values"]["total_family_members"]["value"], 5)
        self.assertEqual(body["values"]["drinking_water_source"]["value"], "Handpump")
        self.assertEqual(body["values"]["monthly_income_bracket"]["value"], "< ₹10,000")
        self.assertEqual(body["issues"], [])
        self.assertEqual(body["unmatched"], ["kuch aur"])

    def test_invalid_answer_becomes_issue(self):
        res = self.post(FakeLLM([a("total_family_members", "45")]))
        body = res.json()
        self.assertNotIn("total_family_members", body["values"])
        self.assertEqual(len(body["issues"]), 1)
        self.assertTrue(body["issues"][0].startswith("Total family members:"))

    def test_unanswered_placeholder_is_ignored(self):
        res = self.post(FakeLLM([{"field_id": "total_family_members", "spoken_text": "", "value": ""}]))
        self.assertEqual((res.json()["values"], res.json()["issues"]), ({}, []))

    def test_repeated_answer_needs_review(self):
        res = self.post(FakeLLM([
            a("total_family_members", "4", "chaar log"),
            a("total_family_members", "5", "nahi paanch log"),
        ]))
        body = res.json()
        self.assertEqual(body["values"]["total_family_members"], {"value": 5, "confidence": 0.6})
        self.assertEqual(len(body["issues"]), 1)

    def test_date_field_is_validated(self):
        fields = [{"key": "date_of_birth", "label": "Date of birth", "type": "date"}]
        for raw, expected in (("1990-03-05", {"value": "1990-03-05", "confidence": 0.9}), ("5 March", None)):
            app.dependency_overrides[get_mapper] = lambda raw=raw: FakeLLM([a("date_of_birth", raw)])
            body = self.client.post("/api/extract", json={"transcript": "x", "fields": fields}).json()
            self.assertEqual(body["values"].get("date_of_birth"), expected)

    def test_bad_payload_rejected(self):
        app.dependency_overrides[get_mapper] = lambda: FakeLLM([])
        res = self.client.post("/api/extract", json={"transcript": "x", "fields": [{"key": "a b", "label": "A", "type": "text"}]})
        self.assertEqual(res.status_code, 422)
        res = self.client.post("/api/extract", json={"transcript": "x", "fields": [{"key": "a", "label": "A", "type": "boolean"}]})
        self.assertEqual(res.status_code, 422)

    def test_llm_failure_is_502(self):
        class Broken:
            def extract(self, transcript, form):
                raise RuntimeError("boom")

        res = self.post(Broken())
        self.assertEqual(res.status_code, 502)


if __name__ == "__main__":
    unittest.main()
