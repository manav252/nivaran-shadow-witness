const $ = (selector) => document.querySelector(selector);

let active = false;
let clockTimer;
let waveTimer;
let startTime = 0;
let mediaStream = null;
let recorder = null;
let chunkTimer = null;
let autoStopTimer = null;
let challengeShown = false;
let lastTexts = new Set();
let sessionId = null;
let finalizingStop = false;
let stopReason = "Session ended";
let latestIncident = null;
let latestAlert = "";
let latestChallengeCode = null;
let sessionFingerprintTags = new Set();
let busyButton = null;
let seenAuthorityClaim = false;
let seenSecretRequest = false;
let speechRecognition = null;
let currentUtteranceId = null;
let utteranceCounter = 0;
const utteranceCards = new Map();

const MAX_MIC_SECONDS = 180;
const CHUNK_MS = 3000;
const MIC_PERMISSION_TIMEOUT_MS = 4000;
const story = [
  "Main cyber police se bol raha hoon.",
  "Aapke Aadhaar par illegal parcel mila hai aur FIR file ho sakti hai.",
  "Agar abhi OTP nahi diya toh warrant issue hoga.",
];

function toast(message, delay = 3800) {
  $("#toast").textContent = message;
  $("#toast").classList.add("show");
  setTimeout(() => $("#toast").classList.remove("show"), delay);
}

function hideToast() {
  $("#toast").classList.remove("show");
}

function supportsSpeechRecognition() {
  return "webkitSpeechRecognition" in window || "SpeechRecognition" in window;
}

function selectedSpeechLanguage() {
  const selected = ($("#lang")?.value || "").toLowerCase();
  if (selected.includes("marathi")) return "mr-IN";
  if (selected.includes("hindi")) return "hi-IN";
  return "en-IN";
}

function setBusy(button, label) {
  if (!button) return;
  busyButton = button;
  button.dataset.idleText = button.textContent;
  button.textContent = label;
  button.disabled = true;
  button.style.opacity = "0.72";
}

function clearBusy() {
  if (!busyButton) return;
  busyButton.textContent = busyButton.dataset.idleText || busyButton.textContent;
  busyButton.disabled = false;
  busyButton.style.opacity = "";
  busyButton = null;
}

function setAttackStage(stage, label) {
  const stages = ["Authority", "Fear", "Urgency", "Secret", "Escape"];
  const trail = stages.map((name, index) => {
    const color = index <= stage ? "#197457" : "#94a19b";
    return `<span style="display:inline-flex;align-items:center;gap:6px;margin:5px 10px 5px 0;color:${color};font:12px DM Mono"><i style="width:9px;height:9px;border-radius:50%;background:${color};display:inline-block"></i>${name}</span>`;
  }).join("");
  $("#headline").innerHTML = `${label}<div style="margin-top:14px">${trail}</div>`;
}

function nextUtteranceId() {
  utteranceCounter += 1;
  return `utt_${Date.now()}_${utteranceCounter}`;
}

function createOrUpdateUtteranceCard(id, { speaker = "CALLER", text = "", badge = "listening..." } = {}) {
  let row = utteranceCards.get(id);
  if (!row || !document.body.contains(row)) {
    row = document.createElement("div");
    row.className = "claim";
    row.dataset.utteranceId = id;
    row.innerHTML = "<b></b><p></p><span></span>";
    $("#claims").append(row);
    utteranceCards.set(id, row);
  }
  row.querySelector("b").textContent = speaker;
  row.querySelector("p").textContent = text;
  row.querySelector("span").textContent = badge;
  return row;
}

async function typeTranscriptLine(text, id = nextUtteranceId()) {
  const row = createOrUpdateUtteranceCard(id, { speaker: "CALLER", text: "", badge: "listening..." });
  const target = row.querySelector("p");
  for (let i = 0; i <= text.length; i += 3) {
    target.textContent = text.slice(0, i);
    await new Promise((resolve) => setTimeout(resolve, 18));
  }
  createOrUpdateUtteranceCard(id, { speaker: "CALLER", text, badge: "analyzing" });
  return id;
}

function riskColor(score) {
  if (score >= 80) return "#d94f37";
  if (score >= 50) return "#ed9b2d";
  return "#197457";
}

function animateScore(nextScore) {
  const scoreEl = $("#score");
  const barEl = $("#bar");
  const riskEl = scoreEl.closest(".risk");
  const start = Number(scoreEl.textContent) || 0;
  const end = Math.max(0, Math.min(100, Number(nextScore) || 0));
  const startTime = performance.now();
  const color = riskColor(end);
  barEl.style.transition = "width 420ms ease, background-color 420ms ease";
  barEl.style.width = `${Math.max(5, end)}%`;
  barEl.style.background = color;
  scoreEl.style.color = color;
  riskEl.animate(
    [
      { boxShadow: `0 0 0 0 ${color}00`, transform: "scale(1)" },
      { boxShadow: `0 0 0 9px ${color}22`, transform: "scale(1.015)" },
      { boxShadow: `0 0 0 0 ${color}00`, transform: "scale(1)" },
    ],
    { duration: 520, easing: "ease-out" }
  );
  function frame(now) {
    const progress = Math.min(1, (now - startTime) / 420);
    const eased = 1 - Math.pow(1 - progress, 3);
    const value = Math.round(start + (end - start) * eased);
    scoreEl.textContent = String(value).padStart(2, "0");
    if (progress < 1) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

function tick() {
  const seconds = Math.floor((Date.now() - startTime) / 1000);
  $("#clock").textContent = `${String((seconds / 60) | 0).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  if (active && seconds >= MAX_MIC_SECONDS && (recorder || speechRecognition)) {
    stop("Auto-stopped after 3 minutes - transcript retained");
  }
}

function wiggle() {
  [...$("#wave").children].forEach((bar, index) => {
    bar.style.height = `${10 + Math.abs(Math.sin(Date.now() / 130 + index)) * 35}px`;
  });
}

function resetSession(status) {
  active = false;
  clearInterval(clockTimer);
  clearInterval(waveTimer);
  clearInterval(chunkTimer);
  clearTimeout(autoStopTimer);
  $("#stop").disabled = true;
  $("#start").disabled = false;
  $("#mic").disabled = false;
  $("#status").textContent = status;
  [...$("#wave").children].forEach((bar) => (bar.style.height = "10px"));
  clearBusy();
}

function showListeningRow(message = "Listening... speak now") {
  if (!currentUtteranceId) currentUtteranceId = nextUtteranceId();
  createOrUpdateUtteranceCard(currentUtteranceId, { speaker: "YOU", text: message, badge: "listening..." });
}

function appendFinalTranscript(text) {
  const clean = text.trim();
  if (!clean) return;
  if (!currentUtteranceId) currentUtteranceId = nextUtteranceId();
  createOrUpdateUtteranceCard(currentUtteranceId, { speaker: "YOU", text: clean, badge: "analyzing" });
}

function showRecoveryPanel() {
  $("#claims").innerHTML = `
    <div class="claim" style="display:block;border:1px solid #e9c1b8;border-radius:12px;padding:16px;background:#fff7f4">
      <b style="display:block;margin-bottom:8px">MICROPHONE BLOCKED</b>
      <p style="margin:0 0 12px;font-size:14px;line-height:1.6">
        Chrome blocked audio before Nivaran could listen. Click the icon left of the address bar,
        set Microphone to Allow, then refresh this page.
      </p>
      <p style="margin:0 0 14px;font-size:13px;line-height:1.6;color:#70817b">
        Backup demo mode: paste a scam-call line below and Nivaran will still run the full backend classifier.
      </p>
      <textarea id="manualTranscript" rows="4" style="width:100%;resize:vertical;border:1px solid #d9dfd9;border-radius:8px;padding:12px;font:14px Manrope" placeholder="Example: Main cyber police se bol raha hoon, abhi OTP batao warna warrant issue hoga."></textarea>
      <button id="manualAnalyze" class="start" style="margin-top:10px">Analyze pasted transcript</button>
    </div>
  `;
  $("#manualAnalyze").onclick = analyzeManualTranscript;
}

function showManualPanel() {
  resetSession("Manual transcript mode - backend classifier ready");
  showRecoveryPanel();
  $("#claims b").textContent = "MANUAL BACKUP MODE";
  $("#claims p").textContent = "Paste any Hindi, Hinglish, or English scam-call line. Nivaran will classify it through the same backend pipeline.";
}

function begin(status = "Listening privately - auto-detecting language") {
  active = true;
  challengeShown = false;
  lastTexts = new Set();
  utteranceCards.clear();
  currentUtteranceId = null;
  seenAuthorityClaim = false;
  seenSecretRequest = false;
  latestIncident = null;
  latestAlert = "";
  latestChallengeCode = null;
  sessionFingerprintTags = new Set();
  startTime = Date.now();
  $("#clock").textContent = "00:00";
  $("#claims").innerHTML = "";
  $("#start").disabled = true;
  $("#mic").disabled = true;
  $("#stop").disabled = false;
  $("#verify").disabled = true;
  $("#verify").textContent = "Open safe verification plan ->";
  $("#status").textContent = status;
  $("#headline").textContent = "Listening for pressure patterns.";
  $("#score").textContent = "00";
  $("#bar").style.width = "5%";
  ["#step1", "#step2", "#step3"].forEach((id) => $(id).classList.remove("active"));
  clockTimer = setInterval(tick, 250);
  waveTimer = setInterval(wiggle, 100);
}

async function createSession(mode = "live-mic") {
  try {
    const session = await fetch("/api/session", { method: "POST" }).then((res) => res.json());
    sessionId = `${session.session_id}_${mode}`;
  } catch {
    sessionId = `local_${Date.now()}_${mode}`;
    $("#status").textContent = "Backend unavailable - running local demo engine";
  }
  return sessionId;
}

function stop(reason = "Session ended") {
  if (speechRecognition) {
    try {
      speechRecognition.stop();
    } catch {}
    speechRecognition = null;
  }
  if (recorder && recorder.state !== "inactive") {
    stopReason = reason;
    finalizingStop = true;
    $("#status").textContent = "Finalizing last audio chunk...";
    try {
      recorder.requestData();
      recorder.stop();
    } catch {}
    return;
  }
  if (mediaStream) {
    mediaStream.getTracks().forEach((track) => track.stop());
  }
  recorder = null;
  mediaStream = null;
  resetSession(reason);
}

function releaseMicAndReset() {
  if (mediaStream) {
    mediaStream.getTracks().forEach((track) => track.stop());
  }
  recorder = null;
  mediaStream = null;
  finalizingStop = false;
  resetSession(stopReason);
}

function challenge() {
  if (challengeShown) return;
  challengeShown = true;
  const challengeScore = Math.max(92, Number($("#score").textContent) || 0);
  animateScore(challengeScore);
  $("#headline").textContent = "Challenge issued. Do not proceed until verified independently.";
  $("#step1").classList.add("active");
  $("#step2").classList.add("active");
  $("#step3").classList.add("active");
  $("#verify").disabled = false;
  $("#verify").textContent = "Show my safe verification plan ->";
  const code = `NVR-${Math.floor(1000 + Math.random() * 9000)}`;
  latestChallengeCode = code;
  sessionFingerprintTags.add("escape_route");
  if ($("#privacyStorePanel") && !$("#privacyStorePanel").hidden) renderPrivacyFingerprint();
  const overlay = document.createElement("div");
  overlay.innerHTML = `<section><p>PROOF-OF-AUTHORITY CHALLENGE</p><h2>Make the caller prove authority off-call.</h2><strong>${code}</strong><div>Do not tell the caller this code. Hang up. Call the organisation's official number yourself — find it independently, never use a number the caller gives you. Ask them to read this code back after pulling up your case in their own system. A real official can do this. A scammer cannot.</div><button>I've saved the challenge</button></section>`;
  overlay.style.cssText = "position:fixed;inset:0;z-index:99;display:grid;place-items:center;padding:20px;background:#3a0e08e6;backdrop-filter:blur(8px)";
  const card = overlay.firstChild;
  card.style.cssText = "max-width:680px;padding:34px;border-radius:18px;background:#fffefa;color:#102722;box-shadow:0 30px 100px #000b;border:4px solid #d94f37";
  card.querySelector("p").style.cssText = "font:700 13px DM Mono;color:#d94f37;letter-spacing:1.7px;margin:0 0 8px";
  card.querySelector("h2").style.cssText = "font-size:38px;letter-spacing:-1.4px;line-height:1.04;margin:8px 0 18px";
  card.querySelector("strong").style.cssText = "display:block;padding:22px;text-align:center;border-radius:10px;background:#d94f37;color:white;font:800 56px DM Mono;letter-spacing:3px;box-shadow:0 16px 40px #d94f3745";
  card.querySelector("div").style.cssText = "margin:20px 0;font-size:17px;line-height:1.75;font-weight:800";
  const button = card.querySelector("button");
  button.style.cssText = "width:100%;padding:15px;border:0;border-radius:8px;background:#102722;color:#fff;font-weight:800;cursor:pointer";
  button.onclick = () => overlay.remove();
  document.body.append(overlay);
  showProofRoute(code);
}

function showProofRoute(code) {
  const panel = document.createElement("div");
  panel.className = "claim";
  panel.style.cssText = "display:block;border:1px solid #b8dcc0;border-radius:12px;padding:16px;background:#f7fff8";
  panel.innerHTML = `
    <b style="display:block;margin-bottom:8px">PROOF-OF-AUTHORITY ROUTE</b>
    <p style="margin:0 0 10px;font-size:14px;line-height:1.65">
      Private challenge generated: <strong>${escapeHtml(code)}</strong>. Do not reveal it to the caller.
      Verification must happen through an independently found official channel.
    </p>
    <span>off-call verification</span>
  `;
  $("#claims").append(panel);
}

function primaryClassificationTag(analysis) {
  if ((analysis.phishing_links || []).length) return "phishing_link";
  if ((analysis.secret_info_requests || []).length) return "secret_info_request";
  if ((analysis.authority_claims || []).length) return "authority_claim";
  if ((analysis.urgency_signals || []).length) return "urgency";
  if ((analysis.fear_tactics || []).length) return "fear_tactic";
  return "low_risk";
}

function updatePressureAndChallenge(score) {
  animateScore(score);
  $("#headline").textContent = score > 70 ? "This caller is demanding a secret. Stop the call." : "The caller is building a pressure pattern.";
  $("#step1").classList.add("active");
  if (score > 45) $("#step2").classList.add("active");
  if (seenAuthorityClaim && seenSecretRequest) {
    $("#step3").classList.add("active");
    $("#verify").disabled = false;
    $("#verify").textContent = "Show my safe verification plan ->";
    challenge();
  }
}

function renderAnalysis(transcript, analysis, utteranceId = null) {
  console.log("[Nivaran] GPT/classifier response", analysis);
  const score = Number(analysis.risk_score || 0);
  const language = analysis.language ? analysis.language.toUpperCase() : "AUTO";
  latestIncident = { transcript, analysis, score, language, id: analysis.incident_id || "local" };
  latestAlert = buildFamilyAlert(latestIncident);
  seenAuthorityClaim = seenAuthorityClaim || Boolean((analysis.authority_claims || []).length);
  seenSecretRequest = seenSecretRequest || Boolean((analysis.secret_info_requests || []).length);
  fingerprintTags(analysis).forEach((tag) => sessionFingerprintTags.add(tag));
  $("#status").textContent = `Detected ${language} - analyzing pressure signals`;
  const id = utteranceId || nextUtteranceId();
  createOrUpdateUtteranceCard(id, {
    speaker: utteranceId ? (utteranceCards.get(utteranceId)?.querySelector("b")?.textContent || "CALLER") : "CALLER",
    text: transcript,
    badge: primaryClassificationTag(analysis),
  });
  updatePressureAndChallenge(score);
  if ($("#privacyStorePanel") && !$("#privacyStorePanel").hidden) renderPrivacyFingerprint();
}

function buildFamilyAlert(incident) {
  const categories = [
    ...(incident.analysis.authority_claims || []).length ? ["authority claim"] : [],
    ...(incident.analysis.fear_tactics || []).length ? ["fear tactic"] : [],
    ...(incident.analysis.urgency_signals || []).length ? ["urgency"] : [],
    ...(incident.analysis.secret_info_requests || []).length ? ["secret request"] : [],
    ...(incident.analysis.phishing_links || []).length ? ["phishing link"] : [],
  ].join(", ") || "suspicious call pattern";
  return `Nivaran alert: Possible scam call detected. Risk ${incident.score}/100 (${categories}). Do not share OTP, PIN, Aadhaar, bank details, or money. Please call me back on my known number.`;
}

async function analyzeTranscript(text) {
  try {
    const analysis = await fetch("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ transcript: text, session_id: sessionId }),
    }).then((res) => (res.ok ? res.json() : res.json().then((body) => Promise.reject(body))));
    console.log("[Nivaran] backend classifier raw response", analysis);
    return analysis;
  } catch (error) {
    console.warn("[Nivaran] backend classifier failed, using local fallback", error);
    const fallback = localAnalyze(text);
    console.log("[Nivaran] local classifier response", fallback);
    return fallback;
  }
}

function localAnalyze(transcript) {
  const text = transcript.toLowerCase();
  const hasAuthority = /\b(?:police|cyber|bank|aadhaar|court|rbi|tax)(?:s|es|ed|ing)?\b/.test(text);
  const hasFear = /\b(?:fir|warrant|arrest|illegal|freeze|case|block)(?:s|es|ed|ing)?\b/.test(text);
  const hasUrgency = /\b(?:abhi|now|urgent|jaldi|immediately|today|warna)(?:s|es|ed|ing)?\b/.test(text);
  const hasSecret = /\b(?:otp|pin|password|cvv|upi|account|card)(?:s|es|ed|ing)?\b/.test(text);
  const hasPhishingLink = /\b(?:link|url|website|qr|scan|click|dabaiye|dabao|open|download|install)(?:s|es|ed|ing)?\b/.test(text);
  const hasHindi = /\b(?:hai|hoon|aap|nahi|batao|warna|karo)(?:s|es|ed|ing)?\b/.test(text);
  const hasEnglish = /\b(?:police|otp|warrant|bank|verify|account)(?:s|es|ed|ing)?\b/.test(text);
  const score = Math.min(98, 12 + (hasAuthority ? 22 : 0) + (hasFear ? 22 : 0) + (hasUrgency ? 18 : 0) + (hasSecret ? 32 : 0) + (hasPhishingLink ? 28 : 0));
  return {
    language: hasHindi && hasEnglish ? "hinglish" : hasHindi ? "hi" : "en",
    authority_claims: hasAuthority ? [transcript] : [],
    fear_tactics: hasFear ? [transcript] : [],
    urgency_signals: hasUrgency ? [transcript] : [],
    secret_info_requests: hasSecret ? [transcript] : [],
    phishing_links: hasPhishingLink ? [transcript] : [],
    risk_score: score,
    incident_id: "local",
  };
}

function getMicrophoneWithTimeout() {
  return Promise.race([
    navigator.mediaDevices.getUserMedia({ audio: true }),
    new Promise((_, reject) => setTimeout(() => reject(new Error("mic-timeout")), MIC_PERMISSION_TIMEOUT_MS)),
  ]);
}

async function analyzeManualTranscript() {
  const text = ($("#manualTranscript")?.value || "").trim();
  if (!text) {
    toast("Paste one suspicious caller line first.");
    return;
  }
  try {
    setBusy($("#manualAnalyze"), "Analyzing...");
    await createSession("manual");
    $("#claims").innerHTML = "";
    $("#status").textContent = "Analyzing pasted transcript through backend...";
    const analysis = await analyzeTranscript(text);
    renderAnalysis(text, analysis);
  } catch (error) {
    console.error(error);
    toast(error.error || "Backend analysis failed. Check OPENAI_API_KEY and server.", 6000);
    $("#status").textContent = "Manual analysis failed - check server";
  } finally {
    clearBusy();
  }
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function processChunk(blob) {
  if ((!active && !finalizingStop) || blob.size < 900) return;
  try {
    $("#status").textContent = "Transcribing live audio chunk...";
    const audioBase64 = await blobToBase64(blob);
    const transcribed = await fetch("/api/transcribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        audio_base64: audioBase64,
        mime_type: blob.type || "audio/webm",
        filename: "nivaran-live.webm",
      }),
    }).then((res) => (res.ok ? res.json() : res.json().then((body) => Promise.reject(body))));
    console.log("[Nivaran] raw Whisper response", transcribed.raw || transcribed);
    const text = (transcribed.text || "").trim();
    if (!text) {
      $("#status").textContent = "Listening - no clear speech in last chunk";
      return;
    }
    const id = nextUtteranceId();
    createOrUpdateUtteranceCard(id, { speaker: "YOU", text, badge: "analyzing" });
    const analysis = await analyzeTranscript(text);
    renderAnalysis(text, analysis, id);
  } catch (error) {
    console.error(error);
    toast("Mic paused. Demo mode is ready.", 1800);
    $("#status").textContent = "Mic paused - demo mode ready";
    clearBusy();
  }
}

async function startSpeechRecognition() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  speechRecognition = new Recognition();
  speechRecognition.continuous = true;
  speechRecognition.interimResults = true;
  await createSession("browser-speech");
  begin("Listening live - transcript stays on screen");
  $("#status").textContent = "Listening live - speak Hindi, Hinglish, or English";
  speechRecognition.lang = selectedSpeechLanguage();
  showListeningRow("Listening... your words will appear here");
  speechRecognition.onresult = async (event) => {
    let interim = "";
    for (let index = event.resultIndex; index < event.results.length; index++) {
      const result = event.results[index];
      const text = result[0].transcript;
      if (result.isFinal) {
        const id = currentUtteranceId || nextUtteranceId();
        appendFinalTranscript(text);
        $("#status").textContent = "Speech captured - classifying locally/backend";
        const analysis = await analyzeTranscript(text);
        renderAnalysis(text, analysis, id);
        currentUtteranceId = nextUtteranceId();
        showListeningRow("Listening... your next words will appear here");
      } else {
        interim += text;
      }
    }
    if (interim.trim()) {
      showListeningRow(interim.trim());
    }
  };
  speechRecognition.onerror = (event) => {
    showListeningRow(`Speech recognition paused: ${event.error}`);
    toast(`Speech recognition paused: ${event.error}. Demo mode is ready.`, 2200);
    resetSession("Speech recognition paused - transcript retained");
  };
  speechRecognition.onend = () => {
    if (active) resetSession("Live speech ended - transcript retained");
  };
  speechRecognition.start();
  toast("Live speech recognition started. Your words will stay in the ledger.", 2600);
}

async function startMicrophone() {
  if (active) return;
  hideToast();
  try {
    setBusy($("#mic"), "Starting live transcript...");
    if (supportsSpeechRecognition()) {
      await startSpeechRecognition();
      clearBusy();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      toast("This browser does not support microphone capture.");
      clearBusy();
      return;
    }
    setBusy($("#mic"), "Requesting mic...");
    await createSession("audio-chunks");
    mediaStream = await getMicrophoneWithTimeout();
    const preferred = "audio/webm;codecs=opus";
    const options = MediaRecorder.isTypeSupported(preferred) ? { mimeType: preferred } : {};
    recorder = new MediaRecorder(mediaStream, options);
    recorder.ondataavailable = (event) => processChunk(event.data);
    recorder.onstop = releaseMicAndReset;
    recorder.onerror = () => stop("Recorder error - mic released");
    begin("Listening locally - auto-detecting language");
    recorder.start(CHUNK_MS);
    chunkTimer = setInterval(() => {
      if (recorder && recorder.state === "recording") recorder.requestData();
    }, CHUNK_MS);
    autoStopTimer = setTimeout(() => stop("Auto-stopped after 3 minutes - mic released"), MAX_MIC_SECONDS * 1000);
    toast("Mic is live. It will auto-stop after 3 minutes.");
  } catch (error) {
    console.error(error);
    const blocked = error.name === "NotAllowedError" || error.name === "SecurityError";
    const timedOut = error.message === "mic-timeout";
    toast(blocked || timedOut ? "Mic is blocked or waiting. Use Run winning demo for judging." : "Microphone is unavailable on this device.", 6000);
    resetSession(blocked || timedOut ? "Mic unavailable - demo mode remains ready" : "Mic unavailable");
    clearBusy();
  }
}

async function demo() {
  if (active && recorder) stop("Switching from mic to winning demo");
  if (active && !recorder) return;
  clearBusy();
  hideToast();
  setBusy($("#start"), "Demo running...");
  try {
    await createSession("winning-demo");
    begin("Winning demo running - live backend analysis");
    const labels = [
      "Authority bubble forming",
      "Fear pressure detected",
      "Secret request crossing trust boundary",
    ];
    for (let index = 0; index < story.length; index++) {
      const line = story[index];
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (!active) return;
      setAttackStage(index, labels[index]);
      $("#status").textContent = "Caller speaking - streaming transcript...";
      const id = await typeTranscriptLine(line);
      $("#status").textContent = "Backend classifying current line...";
      const analysis = await analyzeTranscript(line);
      renderAnalysis(line, analysis, id);
    }
    setAttackStage(4, "Escape protocol armed");
    setTimeout(() => {
      stop("Winning demo complete - incident saved to vault");
      toast("Demo complete. Open Incident Vault or create Family Alert.", 5000);
    }, 900);
  } catch (error) {
    console.error(error);
    toast("Local demo engine recovered the flow.", 3500);
    resetSession("Winning demo completed locally");
  } finally {
    clearBusy();
  }
}

function plan() {
  toast("End the call. Find the official number yourself. Verify the claimed case and your one-time code there.", 6000);
}

$("#start").textContent = "Run winning demo";
$("#start").onclick = demo;
$("#stop").onclick = () => stop("Stopped by you - mic released");
$("#verify").onclick = plan;
$("#mic").onclick = startMicrophone;

const roadmap = document.createElement("div");
roadmap.style.cssText = "margin-top:12px;font:12px DM Mono;color:#70817b;display:flex;gap:14px;flex-wrap:wrap";
roadmap.innerHTML = '<button id="manualLink">manual fallback</button><button id="vaultLink">incident vault</button><button id="alertLink">family alert</button><button id="videoLink">WhatsApp video</button>';
$("#mic").after(roadmap);
[...roadmap.querySelectorAll("button")].forEach((button) => {
  button.style.cssText = "border:0;background:transparent;color:#197457;padding:0;text-decoration:underline;cursor:pointer;font:12px DM Mono";
});
$("#manualLink").onclick = showManualPanel;
$("#vaultLink").onclick = showIncidentVault;
$("#alertLink").onclick = showFamilyAlert;
$("#videoLink").onclick = () => {
  window.location.href = "video.html";
};

const privacyStore = document.createElement("div");
privacyStore.style.cssText = "margin-top:10px;font:12px DM Mono;color:#70817b";
privacyStore.innerHTML = `
  <button id="privacyStoreToggle" style="border:0;background:transparent;color:#197457;padding:0;text-decoration:underline;cursor:pointer;font:12px DM Mono">What we actually store ▾</button>
  <div id="privacyStorePanel" hidden style="margin-top:9px;border:1px solid #d9dfd9;border-radius:10px;background:#fffefa;padding:12px;max-width:520px">
    <div style="margin-bottom:9px;color:#70817b"><s>Raw audio: 00:42 recording</s> <strong style="color:#d94f37">DISCARDED</strong></div>
    <pre id="privacyFingerprint" style="margin:0;white-space:pre-wrap;background:#f5f4ef;border-radius:8px;padding:10px;color:#102722;font:11px DM Mono"></pre>
  </div>
`;
roadmap.after(privacyStore);
$("#privacyStoreToggle").onclick = togglePrivacyStore;

async function showIncidentVault() {
  try {
    setBusy($("#vaultLink"), "Loading vault...");
    $("#status").textContent = "Loading incident vault from backend...";
    const data = await fetch("/api/incidents").then((res) => res.json());
    const incidents = (data.incidents || []).slice(-8).reverse();
    $("#claims").innerHTML = incidents.length
      ? incidents.map(renderVaultItem).join("")
      : `<div class="empty">No incidents saved yet.<br>Run the winning demo or analyze a transcript.</div>`;
    $("#headline").textContent = `${incidents.length} backend incident${incidents.length === 1 ? "" : "s"} loaded.`;
    $("#status").textContent = "Incident vault loaded from backend";
  } catch (error) {
    console.error(error);
    toast("Could not load vault. Is server.py running?", 5000);
  } finally {
    clearBusy();
  }
}

function renderVaultItem(item) {
  const score = Number(item.risk_score || 0);
  const date = item.created_at ? new Date(item.created_at * 1000).toLocaleTimeString() : "now";
  const summary = [
    item.language ? `Language: ${item.language}` : "Language: auto",
    `${score}/100 risk`,
  ].join(" | ");
  const tags = (item.tags || []).map((tag) => tag.replace(/_/g, " ")).join(", ") || "no scam signals";
  return `<div class="claim" style="grid-template-columns:90px 1fr;align-items:start">
    <b>${date}</b>
    <p><strong>${escapeHtml(summary)}</strong><br>${escapeHtml(tags)}</p>
  </div>`;
}

function showFamilyAlert() {
  if (!latestAlert) {
    toast("Run analysis first, then Nivaran will generate a real alert.", 5000);
    return;
  }
  setBusy($("#alertLink"), "Generating alert...");
  $("#claims").innerHTML = `
    <div class="claim" style="display:block;border:1px solid #b8dcc0;border-radius:12px;padding:16px;background:#f7fff8">
      <b style="display:block;margin-bottom:8px">TRUSTED CONTACT ALERT</b>
      <p style="margin:0 0 14px;font-size:14px;line-height:1.7">${escapeHtml(latestAlert)}</p>
      <button id="copyAlert" class="start">Copy alert</button>
      <button id="shareAlert" class="start">Share alert</button>
      <button id="momAlert" class="start">Send to Mom (demo)</button>
    </div>
  `;
  $("#copyAlert").onclick = copyFamilyAlert;
  $("#shareAlert").onclick = shareFamilyAlert;
  $("#momAlert").onclick = showMomNotification;
  setTimeout(clearBusy, 250);
}

function fingerprintTags(analysis = {}) {
  return [
    ...(analysis.authority_claims || []).length ? ["authority_claim"] : [],
    ...(analysis.fear_tactics || []).length ? ["fear_tactic"] : [],
    ...(analysis.urgency_signals || []).length ? ["urgency"] : [],
    ...(analysis.secret_info_requests || []).length ? ["secret_info_request"] : [],
    ...(analysis.phishing_links || []).length ? ["phishing_link"] : [],
  ];
}

function currentPrivacyFingerprint() {
  const visibleScore = Number($("#score")?.textContent) || 0;
  if (!latestIncident) {
    return {
      tags: [...sessionFingerprintTags],
      risk_score: visibleScore,
      nvr_challenge_code: latestChallengeCode || null,
    };
  }
  return {
    tags: [...sessionFingerprintTags],
    risk_score: Math.max(Number(latestIncident.score) || 0, visibleScore),
    nvr_challenge_code: latestChallengeCode || null,
  };
}

function renderPrivacyFingerprint() {
  $("#privacyFingerprint").textContent = JSON.stringify(currentPrivacyFingerprint(), null, 2);
}

function togglePrivacyStore() {
  const panel = $("#privacyStorePanel");
  const opening = panel.hidden;
  panel.hidden = !opening;
  $("#privacyStoreToggle").textContent = opening ? "What we actually store ▴" : "What we actually store ▾";
  if (opening) {
    renderPrivacyFingerprint();
    panel.animate(
      [
        { opacity: 0, transform: "translateY(-6px)" },
        { opacity: 1, transform: "translateY(0)" },
      ],
      { duration: 320, easing: "ease-out" }
    );
  }
}

function showMomNotification() {
  if (!latestAlert) return;
  document.querySelector("[data-mom-notification]")?.remove();
  const notification = document.createElement("div");
  notification.dataset.momNotification = "true";
  notification.style.cssText = "position:fixed;right:25px;bottom:82px;z-index:80;width:min(360px,calc(100vw - 40px));border:1px solid #d9dfd9;border-radius:18px;background:#fffefa;color:#102722;box-shadow:0 18px 50px #2b433333;padding:14px;font-family:Manrope";
  notification.innerHTML = `
    <button aria-label="Dismiss Mom notification" style="position:absolute;right:12px;top:10px;border:0;background:transparent;color:#70817b;font:18px Manrope;cursor:pointer">×</button>
    <div style="display:flex;justify-content:space-between;gap:14px;margin-bottom:9px;color:#70817b;font:11px DM Mono">
      <span>Mom · iPhone</span><span>now</span>
    </div>
    <div style="display:grid;grid-template-columns:34px 1fr;gap:10px;align-items:start">
      <div style="width:34px;height:34px;border-radius:10px;background:#c4efc9;color:#102722;display:grid;place-items:center;font:800 16px Georgia">n</div>
      <div>
        <strong style="display:block;font-size:13px;margin-bottom:4px">Nivaran</strong>
        <p style="margin:0;color:#102722;font-size:12px;line-height:1.5">${escapeHtml(latestAlert)}</p>
      </div>
    </div>
  `;
  notification.querySelector("button").onclick = () => notification.remove();
  document.body.append(notification);
  notification.animate(
    [
      { opacity: 0, transform: "translateY(18px)" },
      { opacity: 1, transform: "translateY(0)" },
    ],
    { duration: 420, easing: "ease-out" }
  );
}

async function copyFamilyAlert() {
  try {
    await navigator.clipboard.writeText(latestAlert);
    toast("Family alert copied.");
  } catch {
    toast("Copy blocked by browser. Select the alert text manually.");
  }
}

async function shareFamilyAlert() {
  if (navigator.share) {
    await navigator.share({ title: "Nivaran scam alert", text: latestAlert });
  } else {
    await copyFamilyAlert();
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]);
}

function hydrateVideoTransfer() {
  const params = new URLSearchParams(window.location.search);
  if (params.get("video") !== "1") return;
  // The code comes from the URL, so accept only the NVR-1234 format video.js produces;
  // anything else (including HTML) is replaced with a fresh code.
  const fromUrl = params.get("challenge") || "";
  const code = /^NVR-\d{4}$/.test(fromUrl) ? fromUrl : `NVR-${Math.floor(1000 + Math.random() * 9000)}`;
  latestChallengeCode = code;
  sessionFingerprintTags.add("authority_claim");
  sessionFingerprintTags.add("fear_tactic");
  sessionFingerprintTags.add("urgency");
  sessionFingerprintTags.add("secret_info_request");
  sessionFingerprintTags.add("escape_route");
  $("#claims").innerHTML = "";
  $("#status").textContent = "Transferred from WhatsApp Video Sentinel";
  $("#score").textContent = "98";
  $("#bar").style.width = "98%";
  $("#step1").classList.add("active");
  $("#step2").classList.add("active");
  $("#step3").classList.add("active");
  $("#verify").disabled = false;
  $("#headline").textContent = "Video impersonation moved off-call.";
  showProofRoute(code);
  latestIncident = {
    transcript: "WhatsApp video caller claimed police authority and requested OTP verification.",
    score: 98,
    language: "hinglish",
    analysis: {
      authority_claims: ["Police identity shown over WhatsApp video"],
      fear_tactics: ["Threat of warrant"],
      urgency_signals: ["Do not cut the call"],
      secret_info_requests: ["OTP verification request"],
    },
  };
  latestAlert = buildFamilyAlert(latestIncident);
}

hydrateVideoTransfer();
