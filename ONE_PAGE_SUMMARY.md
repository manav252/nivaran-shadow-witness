# Nivaran — One Page Summary

## What is Nivaran?

Nivaran is a privacy-safe **Proof-of-Authority layer** for scam calls, voice calls, and WhatsApp-style video impersonation. Instead of asking a scared user to decide whether a caller is real, Nivaran changes the rule: anyone claiming authority must prove themselves through an independent, off-call verification path.

## Problem

Scammers increasingly impersonate police, banks, cyber cells, courier officials, and government agencies over phone and video calls. They combine authority, fear, urgency, and secret requests:

- “I am from cyber police.”
- “Your Aadhaar is linked to an illegal parcel.”
- “Do not cut the call.”
- “Share the OTP immediately.”
- “Join this WhatsApp video call.”

Most tools try to classify whether a call is suspicious. But during a live scam, users are under pressure and may still comply.

## Solution

Nivaran acts as a user-authorized **Shadow Witness** beside the call. It listens only with permission, converts speech into short privacy-safe claim signals, detects scam-pressure patterns, and generates a private challenge code when the caller asks for secrets or tries to force action.

The core flow:

```text
Claimed authority → pressure detected → NVR challenge code → hang up → verify via official number
```

The user is told not to reveal the code to the caller. Instead, they independently find the official organisation’s number and ask the real authority to verify the case and code through their own system.

## Key Features

1. **Live Claim Ledger**  
   Tracks what the caller is asking the user to believe, including authority claims, fear tactics, urgency, OTP requests, and phishing links.

2. **Pressure Score**  
   Shows a live scam-pressure score that rises as risk signals appear.

3. **Proof-of-Authority Challenge**  
   Generates a private `NVR-XXXX` code when authority + secret request patterns align.

4. **Trusted Contact Alert**  
   Creates a safety message for a trusted contact, demonstrated with a mocked “Send to Mom” notification.

5. **Privacy Fingerprint**  
   Shows that raw audio is discarded. Only redacted tags, risk score, and NVR code are stored.

6. **WhatsApp Video Sentinel**  
   Simulates a fake police WhatsApp video call in real time and transfers the same NVR challenge into the main Proof-of-Authority shield.

## Novelty

Nivaran is not just another scam detector. Its novelty is the **Proof-of-Authority protocol**:

> We do not detect trust. We make authority prove itself.

This flips the burden away from the victim and onto the caller claiming power.

## Tech Stack

- Python backend: `server.py`
- JavaScript frontend: `live.js`, `video.js`
- HTML/CSS UI: `live.html`, `video.html`
- OpenAI Whisper transcription when API key is available
- OpenAI JSON classifier when API key is available
- Local fallback classifier for reliable offline demo
- Local JSON incident vault

## Feasibility

Nivaran does not claim to break into WhatsApp calls. WhatsApp is end-to-end encrypted and does not expose live call streams to third-party apps. The production path is a user-authorized companion shield through microphone permission, OS call-screening where available, share sheets, or uploaded voice/video evidence.

The hackathon prototype proves the important security primitive: **authority must be verified off-call before the user obeys.**

## Demo Links

Run locally:

```bash
python3 server.py
```

Open:

```text
http://localhost:8000/live.html
http://localhost:8000/video.html
```

## One-Line Pitch

**Nivaran is a scam-call seatbelt: a private AI witness that turns caller pressure into an off-call proof challenge.**
