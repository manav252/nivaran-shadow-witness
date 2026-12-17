import json
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import server  # noqa: E402


class LocalAnalyzeTests(unittest.TestCase):
    def test_scam_call_reaches_danger_range(self):
        analysis = server.local_analyze("Main cyber police se hoon, OTP batao abhi")
        self.assertEqual(analysis["language"], "hinglish")
        self.assertGreaterEqual(analysis["risk_score"], 80)
        self.assertTrue(analysis["secret_info_requests"])

    def test_ordinary_words_are_not_flagged(self):
        analysis = server.local_analyze("I know you went shopping first")
        self.assertEqual(analysis["risk_score"], 12)
        self.assertEqual(server.privacy_fingerprint(analysis)["tags"], [])

    def test_inflected_forms_still_match(self):
        analysis = server.local_analyze("Your account will be blocked")
        self.assertTrue(analysis["fear_tactics"])
        self.assertTrue(analysis["secret_info_requests"])

    def test_score_is_capped(self):
        text = "Police warrant: share your OTP now and click this link"
        self.assertEqual(server.local_analyze(text)["risk_score"], 98)


class FingerprintTests(unittest.TestCase):
    def test_fingerprint_has_no_transcript_text(self):
        transcript = "Cyber police here, tell me the OTP immediately"
        fingerprint = server.privacy_fingerprint(server.local_analyze(transcript))
        self.assertNotIn("OTP", json.dumps(fingerprint))
        self.assertEqual(fingerprint["tags"], ["authority_claim", "urgency", "secret_info_request"])

    def test_normalize_analysis_coerces_model_output(self):
        result = server.normalize_analysis(
            {"language": "fr", "authority_claims": "police", "fear_tactics": None, "risk_score": "140"}
        )
        self.assertEqual(result["language"], "en")
        self.assertEqual(result["authority_claims"], ["police"])
        self.assertEqual(result["fear_tactics"], [])
        self.assertEqual(result["risk_score"], 100)
        self.assertEqual(server.normalize_analysis("nonsense")["risk_score"], 0)


class StaticPathTests(unittest.TestCase):
    def test_pages_and_assets_are_public(self):
        for path in ["/", "/live.html", "/styles.css", "/video.js?v=2"]:
            self.assertTrue(server.is_public_path(path), path)

    def test_private_files_are_hidden(self):
        for path in ["/data/incidents.json", "/server.py", "/.git/config", "/%2egit/config", "/.env"]:
            self.assertFalse(server.is_public_path(path), path)


class ApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.saved_paths = (server.DATA_DIR, server.INCIDENTS_PATH, server.OPENAI_API_KEY)
        server.DATA_DIR = Path(cls.tmp.name)
        server.INCIDENTS_PATH = server.DATA_DIR / "incidents.json"
        server.OPENAI_API_KEY = None
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.NivaranHandler)
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        server.DATA_DIR, server.INCIDENTS_PATH, server.OPENAI_API_KEY = cls.saved_paths
        cls.tmp.cleanup()

    def request(self, path, body=None, raw=None):
        data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
        req = urllib.request.Request(self.base + path, data=data, headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=5) as res:
                return res.status, res.read()
        except urllib.error.HTTPError as exc:
            return exc.code, exc.read()

    def test_health(self):
        status, body = self.request("/api/health?t=1")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body), {"ok": True, "openai_key": False})

    def test_analyze_saves_only_the_fingerprint(self):
        status, body = self.request("/api/analyze", {"transcript": "Bank se bol raha hoon, PIN batao", "session_id": "s1"})
        self.assertEqual(status, 200)
        incident_id = json.loads(body)["incident_id"]
        stored = json.loads(server.INCIDENTS_PATH.read_text())
        incident = next(item for item in stored if item["id"] == incident_id)
        self.assertNotIn("transcript", incident)
        self.assertNotIn("PIN", json.dumps(incident))
        self.assertIn("secret_info_request", incident["tags"])

    def test_only_well_formed_session_ids_are_stored(self):
        for sent, kept in [("nvr_ab12_video", "nvr_ab12_video"), ({"x": 1}, None), ("a" * 500, None), ("<b>", None)]:
            status, body = self.request("/api/analyze", {"transcript": "hello there", "session_id": sent})
            self.assertEqual(status, 200)
            incident_id = json.loads(body)["incident_id"]
            stored = json.loads(server.INCIDENTS_PATH.read_text())
            self.assertEqual(next(i for i in stored if i["id"] == incident_id)["session_id"], kept, sent)

    def test_bad_requests_get_400(self):
        cases = [
            ("/api/analyze", None, b"{bad"),
            ("/api/analyze", [1], None),
            ("/api/analyze", {"transcript": 5}, None),
            ("/api/analyze", {"transcript": "  "}, None),
            ("/api/transcribe", {"audio_base64": "@@@"}, None),
        ]
        for path, body, raw in cases:
            status, _ = self.request(path, body, raw)
            self.assertEqual(status, 400, (path, body, raw))

    def test_openai_errors_are_reported_as_bad_gateway(self):
        import io
        from unittest import mock

        error = urllib.error.HTTPError("https://api.openai.com", 401, "Unauthorized", {}, io.BytesIO(b'{"error": "bad key"}'))
        with mock.patch.object(server, "OPENAI_API_KEY", "sk-test"), mock.patch.object(server, "openai_request", side_effect=error):
            status, body = self.request("/api/analyze", {"transcript": "hello"})
        self.assertEqual(status, 502)
        self.assertEqual(json.loads(body)["upstream_status"], 401)

    def test_unparseable_model_output_is_a_bad_gateway(self):
        from unittest import mock

        replies = [
            {"choices": [{"message": {"content": "Sure! Here is the JSON you asked for"}}]},
            {"choices": []},
            {"error": "something"},
            {"choices": [{"message": {"content": None}}]},
        ]
        saved_before = len(server.load_incidents())
        for reply in replies:
            with mock.patch.object(server, "OPENAI_API_KEY", "sk-test"), mock.patch.object(server, "openai_request", return_value=reply):
                status, body = self.request("/api/analyze", {"transcript": "hello"})
            self.assertEqual(status, 502, reply)
            self.assertIn("not valid JSON", json.loads(body)["error"])
        self.assertEqual(len(server.load_incidents()), saved_before)

    def test_private_files_are_not_served(self):
        self.assertEqual(self.request("/server.py")[0], 404)
        self.assertEqual(self.request("/data/incidents.json")[0], 404)
        self.assertEqual(self.request("/live.html")[0], 200)


class UploadHeaderTests(unittest.TestCase):
    def test_mime_type_keeps_plain_audio_types_only(self):
        self.assertEqual(server.upload_mime_type("audio/webm;codecs=opus"), "audio/webm")
        self.assertEqual(server.upload_mime_type("audio/mp4"), "audio/mp4")
        self.assertEqual(server.upload_mime_type('audio/webm\r\n\r\n--x\r\nContent-Disposition: form-data; name="model"'), "audio/webm")
        self.assertEqual(server.upload_mime_type("text/html"), "audio/webm")
        self.assertEqual(server.upload_mime_type(None), "audio/webm")

    def test_filename_cannot_break_out_of_its_header(self):
        name = server.upload_filename('a.webm"\r\nContent-Type: text/plain')
        self.assertNotIn('"', name)
        self.assertNotIn("\r", name)
        self.assertNotIn("\n", name)
        self.assertEqual(server.upload_filename("chunk-3.webm"), "chunk-3.webm")
        self.assertEqual(server.upload_filename(""), "nivaran-chunk.webm")
        self.assertEqual(server.upload_filename(["x"]), "nivaran-chunk.webm")

    def test_audio_containing_the_old_boundary_is_sent_whole(self):
        import email.parser
        import io
        from unittest import mock

        audio = b"\x1aE\xdf\xa3" + b"\r\n------nivaran-boundary--\r\n" + bytes(range(256))
        sent = {}

        def fake_urlopen(req, timeout):
            sent["request"] = req
            return io.BytesIO(b'{"text": "ok"}')

        with mock.patch.object(server, "OPENAI_API_KEY", "sk-test"), mock.patch.object(server.urllib.request, "urlopen", fake_urlopen):
            self.assertEqual(server.transcribe_audio(audio, "chunk.webm", "audio/webm"), {"text": "ok"})
        req = sent["request"]
        message = email.parser.BytesParser().parsebytes(
            b"Content-Type: " + req.get_header("Content-type").encode() + b"\r\n\r\n" + req.data
        )
        parts = {part.get_param("name", header="content-disposition"): part.get_payload(decode=True) for part in message.get_payload()}
        self.assertEqual(parts["model"], b"whisper-1")
        self.assertEqual(parts["file"], audio)


class VaultTests(unittest.TestCase):
    def test_concurrent_saves_are_not_lost(self):
        with tempfile.TemporaryDirectory() as tmp:
            saved = (server.DATA_DIR, server.INCIDENTS_PATH)
            server.DATA_DIR = Path(tmp)
            server.INCIDENTS_PATH = server.DATA_DIR / "incidents.json"
            try:
                threads = [threading.Thread(target=server.save_incident, args=({"id": i},)) for i in range(40)]
                for thread in threads:
                    thread.start()
                for thread in threads:
                    thread.join()
                self.assertEqual(len(server.load_incidents()), 40)
                server.INCIDENTS_PATH.write_text("{corrupt")
                self.assertEqual(len(server.load_incidents()), saved_before)
            finally:
                server.DATA_DIR, server.INCIDENTS_PATH = saved


if __name__ == "__main__":
    unittest.main()
