# Changelog

## Unreleased

### Fixes
- When OpenAI sends back an analysis that is not valid JSON, `/api/analyze` answers 502 instead of a 503 carrying the Python parse error.
- Audio sent to Whisper uses a random multipart boundary. The fixed one could appear inside a recording and cut the file short.
- OpenAI errors come back as 502 with the upstream status, instead of passing on codes such as 401.
- Pressing Reject during the WhatsApp video demo now stops the call instead of letting it play on to "Challenge armed".

### Security and privacy
- The file name and audio type sent to Whisper are sanitised, so a crafted request cannot add fields to the OpenAI upload.
- Only well-formed session ids are stored in the incident vault.
- A crafted `live.html?video=1&challenge=...` link could inject script into the page; only `NVR-1234` codes are accepted now and the code is escaped.
- The server only serves the prototype's HTML, JS, CSS and image files. `data/incidents.json`, `.git` and `server.py` were previously downloadable.
- The incident vault stores a privacy fingerprint (language, signal tags, risk score) instead of the full transcript, matching the "What we actually store" panel. Transcripts and Whisper output are no longer printed to the console.

### Fixed
- Scam keywords are matched as whole words, so "know", "shopping" or "first" no longer count as urgency, a PIN request or an FIR threat. Applies to both the server and browser fallbacks.
- The vault lives next to `server.py` whatever folder the server is started from, writes are locked and atomic, and a missing or corrupt file reads as empty.
- Malformed API requests return `400` with a reason instead of `503`, and request bodies are limited to 35 MB.
- API routes work with query strings and trailing slashes.
- OpenAI classifier output is normalised (lists, known language, score clamped to 0-100).

### Changed
- `data/incidents.json` is no longer tracked in git; the server creates it.
