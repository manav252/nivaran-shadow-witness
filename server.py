#!/usr/bin/env python3
import base64
import json
import os
import re
import threading
import time
import urllib.error
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path, PurePosixPath
from urllib.parse import unquote, urlsplit
from uuid import uuid4


OPENAI_API_KEY = os.environ.get("OPENAI_API_KEY")
OPENAI_BASE = "https://api.openai.com/v1"
STATIC_DIR = Path(__file__).resolve().parent
DATA_DIR = STATIC_DIR / "data"
INCIDENTS_PATH = DATA_DIR / "incidents.json"
MAX_INCIDENTS = 100
# Whisper accepts files up to 25 MB; base64 adds about a third on top.
MAX_BODY_BYTES = 35 * 1024 * 1024
_incidents_lock = threading.Lock()
STATIC_SUFFIXES = {".html", ".js", ".css", ".png", ".jpg", ".jpeg", ".svg", ".ico", ".webp", ".gif"}

CLASSIFIER_PROMPT = """You are Nivaran, a scam-call analysis engine. You receive a transcript
chunk of a phone/video call, possibly in Hindi, Hinglish, or English.
Classify statements into these categories. Return ONLY valid JSON, no
markdown, no preamble:
{
  "language": "hi" | "en" | "hinglish",
  "authority_claims": ["short quote or paraphrase"],
  "fear_tactics": ["..."],
  "urgency_signals": ["..."],
  "secret_info_requests": ["..."],
  "phishing_links": ["..."],
  "risk_score": integer 0-100
}
If a category has no matches, return an empty array. Do not invent
content not present in the transcript. Put requests to click a link,
open a WhatsApp/website link, install an app, scan a QR code, or press
a suspicious link under phishing_links."""


def load_incidents():
    try:
        incidents = json.loads(INCIDENTS_PATH.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return []
    return incidents if isinstance(incidents, list) else []


def save_incident(incident):
    # The server is threaded, so two analyses finishing together could
    # otherwise both read the old list and one incident would be lost.
    with _incidents_lock:
        incidents = load_incidents()
        incidents.append(incident)
        DATA_DIR.mkdir(exist_ok=True)
        tmp_path = INCIDENTS_PATH.with_suffix(".json.tmp")
        tmp_path.write_text(json.dumps(incidents[-MAX_INCIDENTS:], indent=2), encoding="utf-8")
        tmp_path.replace(INCIDENTS_PATH)


SIGNAL_TAGS = {
    "authority_claims": "authority_claim",
    "fear_tactics": "fear_tactic",
    "urgency_signals": "urgency",
    "secret_info_requests": "secret_info_request",
    "phishing_links": "phishing_link",
}


def privacy_fingerprint(analysis):
    """What the vault keeps: signal tags and the score, never the words spoken."""
    return {
        "language": analysis.get("language"),
        "tags": [tag for key, tag in SIGNAL_TAGS.items() if analysis.get(key)],
        "risk_score": analysis.get("risk_score", 0),
    }


def normalize_analysis(analysis):
    """Coerce model output into the shape the UI and vault expect.

    The model is asked for JSON, but nothing stops it returning a string
    instead of a list, a score as text, or a score above 100.
    """
    if not isinstance(analysis, dict):
        analysis = {}
    result = {"language": analysis.get("language") if analysis.get("language") in {"hi", "en", "hinglish"} else "en"}
    for key in SIGNAL_TAGS:
        value = analysis.get(key) or []
        if isinstance(value, str):
            value = [value]
        result[key] = [str(item) for item in value if str(item).strip()] if isinstance(value, list) else []
    try:
        score = int(float(analysis.get("risk_score", 0)))
    except (TypeError, ValueError):
        score = 0
    result["risk_score"] = max(0, min(score, 100))
    return result


def mentions(text, terms):
    """True if any term appears as a whole word (plurals and -ed/-ing allowed).

    Plain substring checks flagged "know" as "now", "shopping" as "pin" and
    "first" as "fir", which pushed harmless calls into the danger range.
    """
    pattern = r"\b(?:" + "|".join(re.escape(term) for term in terms) + r")(?:s|es|ed|ing)?\b"
    return re.search(pattern, text) is not None


def local_analyze(transcript):
    text = transcript.lower()
    authority_terms = ["police", "cyber", "bank", "rbi", "court", "aadhaar", "income tax"]
    fear_terms = ["fir", "warrant", "arrest", "illegal", "block", "freeze", "case"]
    urgency_terms = ["abhi", "immediately", "urgent", "now", "jaldi", "within", "today"]
    secret_terms = ["otp", "pin", "password", "cvv", "upi", "card", "account"]
    phishing_terms = ["link", "url", "website", "qr", "scan", "click", "dabaiye", "dabao", "open", "download", "install"]
    has_hindi = mentions(text, ["hai", "hoon", "aap", "nahi", "batao", "warna", "karo"])
    has_english = mentions(text, ["police", "otp", "warrant", "bank", "account", "verify"])
    language = "hinglish" if has_hindi and has_english else "hi" if has_hindi else "en"

    def hits(terms, label):
        return [f"{label}: {transcript}"] if mentions(text, terms) else []

    analysis = {
        "language": language,
        "authority_claims": hits(authority_terms, "Authority claim"),
        "fear_tactics": hits(fear_terms, "Fear tactic"),
        "urgency_signals": hits(urgency_terms, "Urgency signal"),
        "secret_info_requests": hits(secret_terms, "Secret request"),
        "phishing_links": hits(phishing_terms, "Phishing link"),
        "risk_score": 0,
    }
    score = 12
    score += 22 if analysis["authority_claims"] else 0
    score += 22 if analysis["fear_tactics"] else 0
    score += 18 if analysis["urgency_signals"] else 0
    score += 32 if analysis["secret_info_requests"] else 0
    score += 28 if analysis["phishing_links"] else 0
    analysis["risk_score"] = min(score, 98)
    return analysis


def openai_request(path, payload):
    if not OPENAI_API_KEY:
        raise RuntimeError("OPENAI_API_KEY is not set")
    req = urllib.request.Request(
        f"{OPENAI_BASE}{path}",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {OPENAI_API_KEY}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as res:
        return json.loads(res.read().decode("utf-8"))


def transcribe_audio(audio_bytes, filename, mime_type):
    if not OPENAI_API_KEY:
        raise RuntimeError("OPENAI_API_KEY is not set")

    # A fixed boundary could also turn up inside the audio bytes and cut the
    # file short, so pick a random one that does not.
    boundary = f"----nivaran-{uuid4().hex}"
    while boundary.encode("ascii") in audio_bytes:
        boundary = f"----nivaran-{uuid4().hex}"
    parts = []

    def add_field(name, value):
        parts.append(
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="{name}"\r\n\r\n'
            f"{value}\r\n".encode("utf-8")
        )

    add_field("model", "whisper-1")
    add_field("response_format", "json")
    parts.append(
        (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="file"; filename="{filename}"\r\n'
            f"Content-Type: {mime_type}\r\n\r\n"
        ).encode("utf-8")
        + audio_bytes
        + b"\r\n"
    )
    parts.append(f"--{boundary}--\r\n".encode("utf-8"))

    req = urllib.request.Request(
        f"{OPENAI_BASE}/audio/transcriptions",
        data=b"".join(parts),
        headers={
            "Authorization": f"Bearer {OPENAI_API_KEY}",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=45) as res:
        return json.loads(res.read().decode("utf-8"))


SESSION_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def session_id(value):
    """The client's session id if it looks like one ("nvr_..._video"), else None.

    It is stored in the incident vault, so arbitrary objects or long text are not kept.
    """
    return value if isinstance(value, str) and SESSION_ID.match(value) else None


AUDIO_MIME = re.compile(r"^audio/[a-z0-9.+-]+$")


def upload_mime_type(value):
    """The client's audio type, or audio/webm if it is not a plain audio/* type.

    It is written into a multipart header sent to OpenAI, so quotes or line
    breaks from the browser must never get through.
    """
    if isinstance(value, str):
        value = value.split(";", 1)[0].strip().lower()  # "audio/webm;codecs=opus"
        if AUDIO_MIME.match(value):
            return value
    return "audio/webm"


def upload_filename(value):
    """A safe file name for the multipart header: letters, digits, dot, dash and underscore only."""
    name = re.sub(r"[^A-Za-z0-9._-]", "_", value if isinstance(value, str) else "")[:80].strip("._")
    return name or "nivaran-chunk.webm"


def is_public_path(url_path):
    """Only the prototype's pages and assets are served, never data/, .git or server code."""
    path = PurePosixPath(unquote(urlsplit(url_path).path))
    parts = [part for part in path.parts if part != "/"]
    if not parts:
        return True
    if any(part.startswith(".") or part in {"data", "__pycache__"} for part in parts):
        return False
    return path.suffix.lower() in STATIC_SUFFIXES


class BadRequest(Exception):
    pass


class NivaranHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(STATIC_DIR), **kwargs)

    def send_json(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise BadRequest("Invalid Content-Length") from None
        if length <= 0:
            return {}
        if length > MAX_BODY_BYTES:
            raise BadRequest("Request body is too large")
        try:
            data = json.loads(self.rfile.read(length).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise BadRequest("Request body must be valid JSON") from None
        if not isinstance(data, dict):
            raise BadRequest("Request body must be a JSON object")
        return data

    def route(self):
        return urlsplit(self.path).path.rstrip("/") or "/"

    def do_POST(self):
        route = self.route()
        if route == "/api/session":
            self.handle_session()
            return
        if route == "/api/transcribe":
            self.handle_transcribe()
            return
        if route == "/api/analyze":
            self.handle_analyze()
            return
        self.send_json(404, {"error": "Not found"})

    def do_GET(self):
        route = self.route()
        if route == "/api/health":
            self.send_json(200, {"ok": True, "openai_key": bool(OPENAI_API_KEY)})
            return
        if route == "/api/incidents":
            self.send_json(200, {"incidents": load_incidents()})
            return
        if not is_public_path(self.path):
            self.send_json(404, {"error": "Not found"})
            return
        super().do_GET()

    def do_HEAD(self):
        if not is_public_path(self.path):
            self.send_response(404)
            self.end_headers()
            return
        super().do_HEAD()

    def handle_session(self):
        self.send_json(
            200,
            {
                "session_id": f"nvr_{uuid4().hex[:12]}",
                "started_at": int(time.time()),
                "mode": "live-mic",
            },
        )

    def handle_transcribe(self):
        try:
            data = self.read_json()
            audio_b64 = data.get("audio_base64") or ""
            if not isinstance(audio_b64, str):
                raise BadRequest("audio_base64 must be a string")
            mime_type = upload_mime_type(data.get("mime_type"))
            filename = upload_filename(data.get("filename"))
            if not audio_b64:
                self.send_json(400, {"error": "Missing audio_base64"})
                return
            try:
                audio_bytes = base64.b64decode(audio_b64, validate=True)
            except ValueError:
                raise BadRequest("audio_base64 is not valid base64") from None
            result = transcribe_audio(audio_bytes, filename, mime_type)
            self.send_json(200, {"text": result.get("text", "").strip(), "raw": result})
        except BadRequest as exc:
            self.send_json(400, {"error": str(exc)})
        except urllib.error.HTTPError as exc:
            # OpenAI's own status (401 for a bad server key, 429...) is not the browser's
            # fault: report it as a bad gateway, with the upstream code for debugging.
            detail = exc.read().decode("utf-8", errors="replace")[:500]
            self.send_json(502, {"error": "OpenAI transcription failed", "upstream_status": exc.code, "detail": detail})
        except Exception as exc:
            self.send_json(503, {"error": str(exc)})

    def handle_analyze(self):
        try:
            data = self.read_json()
            transcript = data.get("transcript") or ""
            if not isinstance(transcript, str):
                raise BadRequest("transcript must be a string")
            transcript = transcript.strip()
            if not transcript:
                self.send_json(400, {"error": "Missing transcript"})
                return
            if OPENAI_API_KEY:
                result = openai_request(
                    "/chat/completions",
                    {
                        "model": "gpt-4o-mini",
                        "response_format": {"type": "json_object"},
                        "messages": [
                            {"role": "system", "content": CLASSIFIER_PROMPT},
                            {"role": "user", "content": transcript},
                        ],
                        "temperature": 0,
                    },
                )
                try:
                    content = result["choices"][0]["message"]["content"]
                    analysis = normalize_analysis(json.loads(content))
                except (KeyError, IndexError, TypeError, json.JSONDecodeError):
                    self.send_json(502, {"error": "OpenAI returned an analysis that is not valid JSON"})
                    return
            else:
                analysis = local_analyze(transcript)
            incident = {
                "id": f"evt_{uuid4().hex[:10]}",
                "session_id": session_id(data.get("session_id")),
                "created_at": int(time.time()),
                **privacy_fingerprint(analysis),
            }
            save_incident(incident)
            self.send_json(200, {**analysis, "incident_id": incident["id"]})
        except BadRequest as exc:
            self.send_json(400, {"error": str(exc)})
        except urllib.error.HTTPError as exc:
            # OpenAI's own status (401 for a bad server key, 429...) is not the browser's
            # fault: report it as a bad gateway, with the upstream code for debugging.
            detail = exc.read().decode("utf-8", errors="replace")[:500]
            self.send_json(502, {"error": "OpenAI analysis failed", "upstream_status": exc.code, "detail": detail})
        except Exception as exc:
            self.send_json(503, {"error": str(exc)})


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8000"))
    server = ThreadingHTTPServer(("127.0.0.1", port), NivaranHandler)
    print(f"Nivaran running at http://localhost:{port}/live.html")
    server.serve_forever()
