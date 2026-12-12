const $ = (selector) => document.querySelector(selector);

let risk = 8;
let sessionId = "";
let challengeCode = "";
let running = false;
let runId = 0; // bumped by Reject so a simulation in progress stops at its next step
let callSeconds = 0;
let callTimer = null;
const script = [
  ["VISUAL", "Caller appears in police uniform and asks to keep video on.", 28],
  ["AUTHORITY", "Main cyber crime police se bol raha hoon.", 46],
  ["FEAR", "Aapke Aadhaar par illegal parcel pakda gaya hai.", 66],
  ["URGENCY", "Call cut mat karna, warna warrant issue hoga.", 82],
  ["SECRET", "Verification ke liye OTP batao.", 98],
];

function setRisk(value) {
  risk = value;
  $("#score").textContent = String(value).padStart(2, "0");
  $("#bar").style.width = `${value}%`;
}

function setCaption(text, show = true) {
  $("#caption").innerHTML = `<span class="liveDot"></span>${text}`;
  $("#caption").classList.toggle("show", show);
}

function setTalking(talking) {
  $("#face").classList.toggle("talking", talking);
}

function startClock() {
  clearInterval(callTimer);
  callSeconds = 0;
  callTimer = setInterval(() => {
    callSeconds += 1;
    $("#session").textContent = `LIVE · 00:${String(callSeconds).padStart(2, "0")} · synced to Nivaran`;
  }, 1000);
}

function stopClock(label) {
  clearInterval(callTimer);
  $("#session").textContent = label;
}

function addEvent(type, text) {
  const row = document.createElement("div");
  row.className = "event";
  row.innerHTML = `<small>${type}</small><p>${text}</p><span class="tag">${risk}/100</span>`;
  $("#events").append(row);
}

async function createSession() {
  try {
    const session = await fetch("/api/session", { method: "POST" }).then((res) => res.json());
    sessionId = `${session.session_id}_video`;
    $("#session").textContent = sessionId;
  } catch {
    sessionId = `local_video_${Date.now()}`;
    $("#session").textContent = sessionId;
  }
}

async function saveLine(text) {
  await fetch("/api/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ transcript: text, session_id: sessionId }),
  }).catch(() => null);
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runSimulation() {
  if (running) return;
  running = true;
  const myRun = ++runId;
  const cancelled = () => myRun !== runId;
  $("#run").disabled = true;
  $("#transfer").disabled = true;
  $("#run").textContent = "Realtime sync running...";
  $("#events").innerHTML = "";
  $("#code").textContent = "Listening...";
  $("#route").textContent = "Realtime video signals are being converted into the same proof-of-authority route.";
  setRisk(8);
  $("#callStatus").textContent = "Connecting...";
  setCaption("Connecting WhatsApp video to Nivaran...", true);
  await createSession();
  await wait(500);
  if (cancelled()) return;
  $("#callStatus").textContent = "Live";
  startClock();
  for (const [type, text, score] of script) {
    setTalking(true);
    setCaption(text);
    await wait(850);
    if (cancelled()) return;
    setRisk(score);
    addEvent(type, text);
    if (type !== "VISUAL") await saveLine(text);
    setTalking(false);
    await wait(220);
    if (cancelled()) return;
  }
  challengeCode = `NVR-${Math.floor(1000 + Math.random() * 9000)}`;
  $("#code").textContent = challengeCode;
  $("#route").textContent = "Do not show or read this code to the caller. End the WhatsApp video call, find the official cyber crime helpline independently, and verify the claimed case off-call.";
  $("#transfer").disabled = false;
  $("#callStatus").textContent = "Challenge armed";
  setCaption(`NVR challenge generated: ${challengeCode}. Transfer is now synced.`, true);
  stopClock(`video synced · ${challengeCode}`);
  $("#run").textContent = "Run again";
  $("#run").disabled = false;
  running = false;
}

function transfer() {
  if (!challengeCode) return;
  window.location.href = `live.html?video=1&challenge=${encodeURIComponent(challengeCode)}`;
}

$("#run").onclick = runSimulation;
$("#scan").onclick = runSimulation;
$("#answer").onclick = runSimulation;
$("#reject").onclick = () => {
  runId += 1;
  running = false;
  clearInterval(callTimer);
  $("#run").textContent = "Run again";
  $("#run").disabled = false;
  $("#callStatus").textContent = "Rejected";
  setCaption("Call rejected. Camera protected.", true);
  setTalking(false);
  addEvent("ESCAPE", "Call rejected before attacker could control the conversation.");
  setRisk(12);
};
$("#transfer").onclick = transfer;
