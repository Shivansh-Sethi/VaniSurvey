import unittest
from datetime import date
from pathlib import Path

from app.services.pipeline import load_form, map_transcript

CENSUS_FORM_PATH = Path(__file__).resolve().parent.parent / "data" / "census_form.json"
FORM = load_form(CENSUS_FORM_PATH)
TODAY = date(2026, 11, 28)


class FakeLLM:
    """Stands in for the model, returning what it should extract."""

    def __init__(self, answers, unmatched=None):
        self.answers, self.unmatched = answers, unmatched or []

    def extract(self, transcript, form):
        return {"answers": self.answers, "unmatched": self.unmatched}


def a(fid, spoken, value=None):
    return {"field_id": fid, "spoken_text": spoken, "value": value if value is not None else spoken}


def run(answers, unmatched=None):
    res = map_transcript("t", FORM, FakeLLM(answers, unmatched), TODAY)
    return {f["field_id"]: f for f in res["fields"]}, res


class PipelineTests(unittest.TestCase):
    def test_example_sentence(self):
        by_id, res = run([a("name", "NIKITA"), a("age", "25")])
        self.assertEqual(by_id["name"]["value"], "Nikita")
        self.assertEqual(by_id["age"]["value"], 25)
        self.assertTrue(all(f["status"] == "valid" for f in res["fields"]))

    def test_select_alias_and_boolean(self):
        by_id, _ = run([a("sex", "gender woman", "woman"), a("literate", "yes"), a("marital_status", "single")])
        self.assertEqual(by_id["sex"]["value"], "female")
        self.assertIs(by_id["literate"]["value"], True)
        self.assertEqual(by_id["marital_status"]["value"], "never_married")

    def test_invalid_values_flagged(self):
        by_id, _ = run([a("age", "200"), a("sex", "purple"), a("date_of_birth", "2030-01-01")])
        for fid in ("age", "sex", "date_of_birth"):
            self.assertEqual(by_id[fid]["status"], "invalid", fid)
            self.assertIsNone(by_id[fid]["value"])

    def test_age_dob_mismatch(self):
        by_id, _ = run([a("age", "25"), a("date_of_birth", "1990-05-01")])
        self.assertEqual(by_id["age"]["status"], "needs_review")
        self.assertEqual(by_id["date_of_birth"]["status"], "needs_review")

    def test_age_dob_consistent(self):
        by_id, _ = run([a("age", "36"), a("date_of_birth", "1990-05-01")])
        self.assertEqual(by_id["age"]["status"], "valid")

    def test_unknown_field_and_missing_required(self):
        _, res = run([a("shoe_size", "9")], unmatched=["hello there"])
        self.assertEqual(len(res["unknown_fields"]), 1)
        self.assertEqual(res["unmatched"], ["hello there"])
        self.assertIn("name", {m["field_id"] for m in res["missing_required"]})

    def test_duplicate_field_needs_review(self):
        by_id, _ = run([a("age", "25"), a("age", "26")])
        self.assertEqual(by_id["age"]["value"], 26)
        self.assertEqual(by_id["age"]["status"], "needs_review")

    def test_form_json_is_consistent(self):
        ids = [f["id"] for f in FORM["fields"]]
        self.assertEqual(len(ids), len(set(ids)))
        for f in FORM["fields"]:
            if f["type"] == "select":
                self.assertTrue(f["options"], f["id"])


if __name__ == "__main__":
    unittest.main()
