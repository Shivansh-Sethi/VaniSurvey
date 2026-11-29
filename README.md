# VaniSurvey
A voice-first, offline tool for Indian government enumerators and frontline health/welfare workers.

The worker dictates the doorstep conversation (Wispr Flow or browser speech). The transcript is sent to the
Sarvam extraction service in `backend/`, which fills the form. When the device is offline or the backend
can't be reached, the on-device extractor fills it instead.

```
browser (VaniSurvey UI) --/api/extract--> scripts/serve.mjs (proxy) --> backend/ (FastAPI + Sarvam)
```

## Setup

Create `backend/.env` from the example and add your Sarvam API key:

```sh
cp backend/.env.example backend/.env
# edit backend/.env and set SARVAM_API_KEY
```

## Run with Docker

```sh
docker compose up --build
```

Open [http://localhost:3000](http://localhost:3000). Stop it with `Ctrl+C`.

## Run without Docker

Terminal 1, the Sarvam backend (Python 3.10+):

```sh
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Terminal 2, the frontend (Node 18.17+, no npm install needed):

```sh
npm start              # http://localhost:8081
npm run start:https    # for phones on the same Wi-Fi (microphone needs HTTPS)
```

The frontend server proxies `/api/*` to `BACKEND_URL` (default `http://127.0.0.1:8000`).

## Using Wispr Flow

1. Install and sign in to the Wispr Flow desktop app (or the iOS keyboard).
2. Wispr Flow is the default voice input (**Auto** in Settings). The browser microphone is used only if you choose **Device speech**.
3. On the capture screen, tap the mic. The transcript box gets focus. Hold your Wispr hotkey and speak.
4. Press **Extract**. Sarvam fills the form, and the answers show up for review.

You can also dictate straight into one question: tap its mic and speak. The answer is converted to English
in two ways. The browser's built-in
translator is used first, on the device, where it can: desktop Chrome or Edge, with Hindi, Marathi, Bengali,
Tamil, Telugu or Kannada text in its own script. Everything else goes to Sarvam (`POST /api/translate`),
including all names (which need transliteration), phones, Hindi typed in English letters, other languages,
and any time the browser's model isn't downloaded yet. Nothing is extracted, so say only the answer (for a name, just the name). If conversion fails,
your words are kept, flagged for review, and the survey can still be submitted.

Date questions are plain text boxes. Type **DD/MM/YYYY**, or dictate the date in Hindi or English. A date
that can't be read stays in the box and is not saved.

## Required questions

A survey can't be submitted until every required question is answered. The draft is kept, so it can be
resumed later. Questions hidden by an earlier answer don't count. The census form marks the same questions
as `backend/data/census_form.json`. Imported XLSForm surveys follow their `required` column. The other
built-in surveys have no required questions yet; add `required: true` to a field in `src/config/templates.js`.

## Tests

```sh
cd backend && python -m unittest discover tests
```
