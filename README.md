# Nivaran — Shadow Witness

**A privacy-safe Proof-of-Authority layer for scam calls, voice calls, and WhatsApp-style video impersonation.**

Nivaran is a hackathon prototype built for the **Security + Voice AI** theme. It protects users during high-pressure scam calls by changing the interaction rule:

> We do not ask scared users to decide whether a caller is real.  
> We make anyone claiming authority prove themselves off-call.

---

## Problem

Modern scammers do not only use suspicious links. They use pressure:

- “I am from cyber police.”
- “Your Aadhaar is linked to an illegal parcel.”
- “Do not cut the call.”
- “Share the OTP immediately.”
- “Join this WhatsApp video call; I will show you my police ID.”

During a call, victims are stressed, isolated, and rushed. Most safety tools still expect the victim to notice the scam in real time.

Nivaran flips that burden.

---

## Solution

Nivaran acts as a **Shadow Witness** beside the call.

It listens only with user permission, converts speech into short claim signals, detects pressure patterns, and generates a private **NVR challenge code** when a caller combines:

- authority claims,
- fear or urgency,
- OTP / PIN / secret requests,
- suspicious links,
- WhatsApp-style video impersonation.

The user is then told to hang up, independently find the official phone number, and ask the real organisation to verify the NVR code through their own system.

If the caller cannot pass the off-call challenge, the user does not proceed.

---

## Core Differentiator

Most scam products classify a caller.

Nivaran creates a **Proof-of-Authority protocol**:

```text
Claimed authority → pressure detected → private NVR code → off-call verification → trusted contact alert
```

The memorable rule:

> We do not detect trust. We make authority prove itself.

---

## Features

### 1. Live Claim Ledger

Turns caller speech into a private, structured ledger of what the caller is asking the user to believe.

Detected categories include:

- `authority_claim`
- `fear_tactic`
- `urgency`
- `secret_info_request`
- `phishing_link`

Each utterance gets one stable card that updates from listening to analyzed state.

### 2. Pressure Score

The proof engine calculates and animates a pressure score as new signals arrive.

When authority + secret request align, the score jumps into the danger range and the verification challenge is generated.

### 3. Proof-of-Authority Challenge

Nivaran generates a private code in the format:

```text
NVR-1234
```

The user is instructed:

- do not tell the caller the code,
- hang up,
- independently find the official number,
- ask the real organisation to verify the case and code.

### 4. Trusted Contact Alert

Generates a safety alert for a trusted person.

The demo includes a mocked **Send to Mom** phone notification so judges can see the alert landing somewhere without using a real SMS API.

### 5. Privacy-Safe Fingerprint

Nivaran does not need to store raw call audio.

The demo includes a collapsible **What we actually store** panel showing:

- raw audio discarded,
- only redacted tags,
- risk score,
- NVR challenge code.

### 6. WhatsApp Video Sentinel

The project includes a WhatsApp-style video scam simulation:

- incoming fake police video call,
- real-time incident stream,
- rising pressure score,
- live NVR challenge generation,
- transfer back into the Proof-of-Authority engine.

This demonstrates the intended user-authorized companion flow for WhatsApp-style scams without claiming direct WhatsApp call-stream access.

---

## Tech Stack

- **Frontend:** HTML, CSS, JavaScript
- **Backend:** Python `http.server`
- **Speech transcription:** OpenAI Whisper endpoint (`whisper-1`) when `OPENAI_API_KEY` is available
- **Scam classification:** OpenAI chat completion JSON classifier when `OPENAI_API_KEY` is available
- **Fallback:** Local rule-based classifier for offline demo reliability
- **Storage:** Local JSON incident vault

---

## Project Structure

```text
.
├── live.html       # Main Shadow Witness / Proof-of-Authority UI
├── live.js         # Live shield, mic flow, classifier UI, challenge logic
├── video.html      # WhatsApp video impersonation simulation
├── video.js        # Real-time video scam simulation + transfer flow
├── server.py       # Python backend API
├── data/           # Local incident vault (fingerprints only), created by server, not committed
├── index.html      # Supporting landing/prototype page
├── vault.html      # Supporting vault prototype page
├── radar.html      # Supporting radar prototype page
└── styles.css      # Supporting shared prototype styles
```

---

## Run Locally

```bash
cd /path/to/nivaran
python3 server.py
```

The server only needs the Python standard library (3.9+). It serves the
project folder and keeps its vault in `data/` next to `server.py`, so it
can also be started from another directory with `python3 /path/to/nivaran/server.py`.

Open:

```text
http://localhost:8000/live.html
```

If port `8000` is already busy:

```bash
PORT=8001 python3 server.py
```

Then open:

```text
http://localhost:8001/live.html
```

Optional AI mode:

```bash
export OPENAI_API_KEY="your_api_key_here"
python3 server.py
```

Without an API key, the app still runs using the local fallback classifier.

---

## Demo Flow

### Main Proof-of-Authority Demo

1. Open `live.html` through the local server.
2. Click **Run winning demo**.
3. Watch the claim ledger populate.
4. Watch the pressure score rise.
5. Show the NVR challenge modal.
6. Open **family alert**.
7. Click **Send to Mom (demo)**.
8. Open **What we actually store**.
9. Show that raw audio is discarded and only the privacy fingerprint remains.

### WhatsApp Video Demo

1. Open `video.html`.
2. Click the green answer button or **Run WhatsApp scam simulation**.
3. Watch the live incident stream update in real time.
4. Show the NVR challenge code.
5. Click **Transfer to Proof-of-Authority**.
6. Confirm the same NVR code appears in the main shield.

---

## Backend API

| Endpoint | Method | Purpose |
|---|---:|---|
| `/api/health` | `GET` | Server and API-key health check |
| `/api/session` | `POST` | Create a call-analysis session |
| `/api/transcribe` | `POST` | Transcribe a base64 audio chunk |
| `/api/analyze` | `POST` | Classify transcript into scam-pressure signals |
| `/api/incidents` | `GET` | Return stored privacy fingerprints |

Malformed requests (invalid JSON, a missing or non-string `transcript`,
bad base64 audio, bodies over 35 MB) get a `400` with an `error` message.
Upstream OpenAI failures are passed through with their status code.

### What the server keeps

`/api/analyze` returns the full analysis to the page that asked for it,
but `data/incidents.json` only stores the session id, time, language,
signal tags (`authority_claim`, `fear_tactic`, `urgency`,
`secret_info_request`, `phishing_link`) and risk score. Transcripts and
Whisper output are not written to disk or to the console, and only
HTML, JS, CSS and image files are served, never `data/`, `.git` or
`server.py`. The vault keeps the latest 100 entries.

---

## Feasibility Note

Nivaran does **not** claim to break into WhatsApp calls.

WhatsApp calls are end-to-end encrypted and do not expose live call audio/video streams to third-party web apps. The production path is a user-authorized companion shield:

- microphone permission,
- OS-level call-screening where available,
- share-sheet flow,
- uploaded/forwarded voice note or video evidence,
- explicit user consent.

The hackathon demo simulates the WhatsApp video scam flow and proves the important security primitive: **authority must be verified off-call before the user obeys.**

---

## Tests

```bash
python3 -m unittest discover -s tests -v
```

The tests use only the standard library. They cover the fallback
classifier, the privacy fingerprint, static file rules, API error
responses and concurrent vault writes. CI also runs `node --check` on
the frontend scripts.

---

## Validation

Tested flows:

- live demo completes,
- NVR challenge fires on authority + OTP request,
- pressure score syncs to danger state,
- family alert notification appears,
- privacy fingerprint stores no transcript text,
- WhatsApp video simulation streams events in real time,
- WhatsApp video challenge transfers back to the main shield.

---

## One-Line Pitch

**Nivaran is a scam-call seatbelt: a private AI witness that turns caller pressure into an off-call proof challenge.**
