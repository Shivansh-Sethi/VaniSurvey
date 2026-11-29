import unittest
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app.main import app
from app.services.translator import get_text_client


class FakeText:
    def __init__(self, result):
        self.result, self.calls = result, []

    def translate(self, **kw):
        self.calls.append(("translate", kw))
        return SimpleNamespace(translated_text=self.result)

    def transliterate(self, **kw):
        self.calls.append(("transliterate", kw))
        return SimpleNamespace(transliterated_text=self.result)


class TranslateEndpointTest(unittest.TestCase):
    def tearDown(self):
        app.dependency_overrides.clear()

    def post(self, fake, text, mode):
        app.dependency_overrides[get_text_client] = lambda: fake
        return TestClient(app).post("/api/translate", json={"text": text, "mode": mode})

    def test_translate_mode(self):
        fake = FakeText("She has a fever.")
        res = self.post(fake, "उसे बुखार है", "translate")
        self.assertEqual((res.status_code, res.json()), (200, {"text": "She has a fever."}))
        name, kw = fake.calls[0]
        self.assertEqual((name, kw["source_language_code"], kw["target_language_code"]), ("translate", "auto", "en-IN"))

    def test_transliterate_mode(self):
        fake = FakeText("ramesh kumar")
        res = self.post(fake, "रमेश कुमार", "transliterate")
        self.assertEqual(res.json(), {"text": "ramesh kumar"})
        self.assertEqual(fake.calls[0][0], "transliterate")

    def test_unconverted_or_empty_output_is_502(self):
        for output in ("रमेश", "", None):
            self.assertEqual(self.post(FakeText(output), "रमेश", "translate").status_code, 502)

    def test_bad_input_is_422(self):
        fake = FakeText("x")
        for text, mode in (("", "translate"), ("   ", "translate"), ("a" * 1001, "translate"), ("a", "summarise")):
            self.assertEqual(self.post(fake, text, mode).status_code, 422, (text[:5], mode))
        self.assertEqual(fake.calls, [])


if __name__ == "__main__":
    unittest.main()
