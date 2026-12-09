const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const state = { action: "LONG", browserSide: "LONG", smsCapability: null };

async function api(path, options = {}) {
  const response = await fetch(path, { headers: { "content-type": "application/json" }, ...options });
  const body = await response.json();
  if (!response.ok || body.error) throw new Error(body.error || `Request failed (${response.status})`);
  return body;
}

async function loadDemoSession() {
  const session = await api("/api/demo/session");
  state.smsCapability = session.smsCapability;
  const command = $("#smsCommand");
  command.value = command.value.replace(/AUTH\s+[A-Z0-9-]+/i, `AUTH ${session.smsCapability}`);
  $("#smsPreview").textContent = command.value;
}

function showView(name) {
  $$(".nav-tab").forEach((button) => {
    const active = button.dataset.view === name;
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page"); else button.removeAttribute("aria-current");
  });
  $$(".view-panel").forEach((panel) => panel.classList.toggle("active", panel.id === name));
  const target = document.getElementById(name);
  if (target) {
    const header = document.querySelector(".topbar");
    const top = target.getBoundingClientRect().top + window.scrollY - (header?.offsetHeight || 0) - 12;
    window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  }
}

$$('[data-view]').forEach((button) => button.addEventListener("click", () => showView(button.dataset.view)));

function formatPosition(position) {
  if (!position) return { size: "—", side: "No data", meta: "" };
  const lots = Number(position.baseLots || 0);
  const size = Math.abs(lots / 100).toFixed(2);
  return { size: lots ? `${size} SOL` : "0.00 SOL", side: lots > 0 ? "LONG" : lots < 0 ? "SHORT" : "FLAT", meta: `baseLots ${position.baseLots ?? "0"} · quote ${position.virtualQuoteLots ?? "0"}` };
}

async function refreshLocalPosition() {
  try {
    const body = await api("/api/local/position");
    const display = formatPosition(body);
    $("#localPositionSize").textContent = display.size;
    $("#localPositionSide").textContent = display.side;
    $("#localPositionMeta").textContent = "Demo trading account · synthetic collateral · local only";
  } catch (error) {
    $("#localPositionSide").textContent = "Artifacts not loaded";
    $("#localPositionMeta").textContent = error.message;
  }
}

async function refreshMarket() {
  $("#marketNote").textContent = "Fetching verified public Phoenix market endpoints…";
  try {
    const body = await api("/api/live/market?symbol=SOL");
    const stats = body.stats || {};
    const candidate = stats.lastPrice ?? stats.markPrice ?? stats.price ?? stats.data?.lastPrice ?? stats.data?.markPrice;
    $("#marketPrice").textContent = candidate == null ? "See evidence" : `$${Number(candidate).toLocaleString(undefined, { maximumFractionDigits: 3 })}`;
    const change = stats.change24h ?? stats.data?.change24h;
    $("#marketChange").textContent = change == null ? "—" : `${change}%`;
    $("#marketNote").textContent = "Live mainnet public read · no background polling · execution remains local demo.";
  } catch (error) {
    $("#marketPrice").textContent = "Unavailable";
    $("#marketChange").textContent = "—";
    $("#marketNote").textContent = `Live read unavailable: ${error.message}`;
  }
}

function redactClientText(value) {
  return String(value || "")
    .replace(/\bPIN\s+\d{6}\b/gi, "PIN ••••••")
    .replace(/\bAUTH\s+[A-Z0-9-]+\b/gi, "AUTH ••••••");
}

function redactClientValue(value) {
  if (typeof value === "string") return redactClientText(value);
  if (Array.isArray(value)) return value.map(redactClientValue);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, redactClientValue(child)]));
  return value;
}

function positionSol(position) {
  if (!position || position.baseLots == null) return "—";
  return `${Math.abs(Number(position.baseLots) / 100).toFixed(2)} SOL`;
}

function setVerification(prefix, key, value) {
  const mark = $(`#${prefix}${key}Mark`);
  const label = $(`#${prefix}${key}`);
  if (!mark || !label) return;
  mark.textContent = value === true ? "✓" : value === false ? "×" : "—";
  mark.classList.toggle("verification-good", value === true);
  mark.classList.toggle("verification-bad", value === false);
  label.textContent = value === true ? "Verified" : value === false ? "Not verified" : "Not recorded";
  label.classList.toggle("negative", value === false);
  label.classList.toggle("positive", value === true);
  if (value !== true && value !== false) label.classList.remove("negative", "positive");
}

function formatRecordedAt(value) {
  if (!value) return "recorded event";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "recorded event" : `recorded ${date.toLocaleString()}`;
}

function renderJudgeEvidence(events) {
  const success = events.find((event) => event.status === "confirmed" && event.signatureVerified === true && event.senderVerified === true && event.pinValidated === true && event.receipt);
  const rejected = [...events].reverse().find((event) => event.status === "rejected");

  setVerification("judgeSuccess", "Signature", success?.signatureVerified);
  setVerification("judgeSuccess", "Sender", success?.senderVerified);
  setVerification("judgeSuccess", "Pin", success?.pinValidated);
  $("#judgeSuccessStatus").textContent = success ? "Confirmed" : "No record";
  $("#judgeSuccessStatus").classList.toggle("is-empty", !success);
  $("#judgeSuccessBefore").textContent = positionSol(success?.before || success?.receipt?.before);
  $("#judgeSuccessAfter").textContent = positionSol(success?.after || success?.receipt?.after);
  $("#judgeSuccessExecution").textContent = success?.receipt ? "Local Phoenix receipt · scoped permission path" : "Waiting for the recorded receipt.";
  $("#judgeSuccessMeta").textContent = success ? `${formatRecordedAt(success.receivedAt)} · carrier command redacted in the public view.` : "No authenticated success record is available to this visitor session.";

  setVerification("judgeRejected", "Signature", rejected?.signatureVerified);
  setVerification("judgeRejected", "Sender", rejected?.senderVerified);
  setVerification("judgeRejected", "Pin", rejected?.pinValidated);
  const liveRejectedSummary = $("#liveRejectedSummary");
  if (liveRejectedSummary) {
    if (!rejected) {
      liveRejectedSummary.textContent = "No live rejected event is available to this visitor session.";
    } else {
      const check = (value) => value === true ? "verified" : value === false ? "not verified" : "not recorded";
      liveRejectedSummary.textContent = `Latest live record: signature ${check(rejected.signatureVerified)} · sender ${check(rejected.senderVerified)} · PIN ${check(rejected.pinValidated)} · rejected before Phoenix. ${formatRecordedAt(rejected.receivedAt)}.`;
    }
  }
}

function renderReceipt(receipt) {
  if (!receipt) return;
  const list = $("#receipts");
  if (list.querySelector(".empty-state")) list.innerHTML = "";
  const row = document.createElement("div");
  row.className = "receipt-row";
  const dot = document.createElement("span");
  dot.className = "receipt-dot";
  const main = document.createElement("div");
  main.className = "receipt-main";
  const title = document.createElement("strong");
  title.textContent = redactClientText(receipt.command || receipt.executionId || "Signed transaction");
  const detail = document.createElement("small");
  detail.textContent = receipt.receipt?.mode === "scoped-phoenix-permission" ? "Phoenix local permission receipt" : "receipt recovered";
  main.append(title, detail);
  const status = document.createElement("span");
  status.className = "receipt-status";
  status.textContent = receipt.status || "received";
  row.append(dot, main, status);
  list.prepend(row);
}

async function refreshReceipts() {
  try {
    const body = await api("/api/receipts");
    const list = $("#receipts");
    list.innerHTML = "";
    if (!body.receipts?.length && !body.relay?.length) { list.innerHTML = '<div class="empty-state">No gateway receipts yet.</div>'; return; }
    [...(body.receipts || []), ...(body.relay || [])].reverse().forEach(renderReceipt);
  } catch (error) { $("#receipts").innerHTML = `<div class="empty-state">${error.message}</div>`; }
}

let twilioRefreshInFlight = false;
async function refreshTwilioEvents() {
  const output = $("#twilioResult");
  if (!output || twilioRefreshInFlight) return;
  twilioRefreshInFlight = true;
  try {
    const body = await api("/api/sms/events", { cache: "no-store" });
    const events = body.events || [];
    renderJudgeEvidence(events);
    output.textContent = events[0] ? "Latest carrier event is rendered in the verified evidence panel above. Sensitive identifiers and receipt internals stay hidden here." : "No Twilio SMS received for this demo session.";
  } catch (error) {
    output.textContent = `Twilio proof unavailable:\n${error.message}`;
  } finally {
    twilioRefreshInFlight = false;
  }
}

$$('.trade-tab[data-action]').forEach((button) => button.addEventListener("click", () => {
  state.action = button.dataset.action;
  $$('.trade-tab[data-action]').forEach((item) => item.classList.toggle("active", item === button));
  $("#fixtureQuantity").disabled = state.action === "CLOSE";
}));

$$('.browser-side-tabs .trade-tab').forEach((button) => button.addEventListener("click", () => {
  state.browserSide = button.dataset.browserSide;
  $$('.browser-side-tabs .trade-tab').forEach((item) => item.classList.toggle("active", item === button));
}));

$("#executeLocal").addEventListener("click", async () => {
  const button = $("#executeLocal");
  button.disabled = true;
  button.textContent = "Running developer fixture…";
  try {
    const body = await api("/api/local/direct", { method: "POST", body: JSON.stringify({ side: state.action === "LONG" ? "LONG" : "SHORT", quantity: Number($("#fixtureQuantity").value), priceLimit: Number($("#fixturePrice").value), reduceOnly: state.action === "REDUCE" || state.action === "CLOSE" }) });
    renderReceipt({ command: `${state.action} SOL`, status: "confirmed", receipt: body });
    await refreshLocalPosition();
    alert(`Confirmed in authentic local Phoenix execution.\n${body.executionId}\n\nThis is not a public-chain signature.`);
  } catch (error) { alert(`Execution stopped: ${error.message}`); }
  finally { button.disabled = false; button.innerHTML = "Run developer fixture <span aria-hidden=\"true\">→</span>"; }
});

function base64Bytes(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function bytesBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function syntheticBrowserKey(keyDerivation) {
  const seed = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(keyDerivation)));
  const pkcs8Prefix = Uint8Array.from([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20]);
  const pkcs8 = new Uint8Array(pkcs8Prefix.length + seed.length);
  pkcs8.set(pkcs8Prefix);
  pkcs8.set(seed, pkcs8Prefix.length);
  return crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, false, ["sign"]);
}

$("#executeBrowser").addEventListener("click", async () => {
  const button = $("#executeBrowser");
  const output = $("#browserResult");
  button.disabled = true;
  output.textContent = "Preparing an authentic Phoenix transaction for the synthetic browser wallet…";
  try {
    const preparation = await api("/api/local/client-prepare", {
      method: "POST",
      body: JSON.stringify({ side: state.browserSide, quantity: Number($("#tradeQuantity").value), priceLimit: Number($("#tradePrice").value), reduceOnly: false }),
    });
    const message = base64Bytes(preparation.messageBase64);
    const key = await syntheticBrowserKey(preparation.keyDerivation);
    const signature = new Uint8Array(await crypto.subtle.sign("Ed25519", key, message));
    const wire = new Uint8Array(1 + signature.length + message.length);
    wire[0] = 1;
    wire.set(signature, 1);
    wire.set(message, 1 + signature.length);
    const idempotencyKey = preparation.requestId;
    const relayPath = window.__lastmileTestHold ? "/api/local/relay?hold=1500" : "/api/local/relay";

    const tampered = wire.slice();
    tampered[8] ^= 1;
    let tamperRejected = false;
    try {
      await api(relayPath, { method: "POST", body: JSON.stringify({ requestId: preparation.requestId, idempotencyKey: idempotencyKey + "-tampered", signedTransactionBase64: bytesBase64(tampered) }) });
    } catch {
      tamperRejected = true;
    }
    const submitted = await api(relayPath, {
      method: "POST",
      body: JSON.stringify({ requestId: preparation.requestId, idempotencyKey, signedTransactionBase64: bytesBase64(wire) }),
    });
    const duplicate = await api(relayPath, {
      method: "POST",
      body: JSON.stringify({ requestId: preparation.requestId, idempotencyKey, signedTransactionBase64: bytesBase64(wire) }),
    });
    const recovered = await api("/api/local/relay/" + encodeURIComponent(idempotencyKey));
    output.textContent = JSON.stringify({
      browserSigned: true,
      signerAddress: preparation.signerAddress,
      messageBytes: preparation.messageBytes,
      signedBytes: wire.length,
      tamperedSignatureRejected: tamperRejected,
      submitted: { status: submitted.status, signature: submitted.signature, before: submitted.submission?.before, after: submitted.submission?.after },
      identicalRetry: { duplicate: duplicate.duplicate === true },
      recovered: { status: recovered.status, executionId: recovered.submission?.executionId },
    }, null, 2);
    await refreshReceipts();
  } catch (error) {
    output.textContent = "Browser signing stopped:\n" + error.message;
  } finally {
    button.disabled = false;
  }
});

$("#sendSms").addEventListener("click", async () => {
  const command = $("#smsCommand").value.trim();
  $("#smsPreview").textContent = redactClientText(command);
  $("#smsResult").textContent = "Validating grammar, expiry and bounded capability…";
  try {
    const body = await api("/api/sms/command", { method: "POST", body: JSON.stringify({ command }) });
    $("#smsResult").textContent = JSON.stringify(redactClientValue(body), null, 2);
    renderReceipt(body);
    await refreshLocalPosition();
    await refreshReceipts();
  } catch (error) { $("#smsResult").textContent = `Rejected before execution:\n${error.message}`; }
});

$("#runReplay").addEventListener("click", async () => {
  $("#smsResult").textContent = "Creating a one-use Phoenix permission, consuming it, then resubmitting the identical delegated instruction…";
  try { $("#smsResult").textContent = JSON.stringify(await api("/api/local/delegated-replay", { method: "POST" }), null, 2); } catch (error) { $("#smsResult").textContent = error.message; }
});

$("#refreshMarket").addEventListener("click", refreshMarket);
$("#refreshPosition").addEventListener("click", refreshLocalPosition);
$("#refreshReceipts").addEventListener("click", refreshReceipts);
$("#refreshTwilio").addEventListener("click", refreshTwilioEvents);
const twilioPollTimer = window.setInterval(() => { void refreshTwilioEvents(); }, 2000);
window.addEventListener("pagehide", () => window.clearInterval(twilioPollTimer), { once: true });
$("#resetDemo").addEventListener("click", async () => {
  const button = $("#resetDemo");
  button.disabled = true;
  try {
    await api("/api/demo/reset", { method: "POST" });
    window.location.reload();
  } catch (error) {
    button.disabled = false;
    alert(`Reset failed: ${error.message}`);
  }
});
$("#loadLivePosition").addEventListener("click", async () => {
  const output = $("#livePosition");
  output.textContent = "Reading Phoenix mainnet public state…";
  try { output.textContent = JSON.stringify(await api(`/api/live/position?authority=${encodeURIComponent($("#authority").value.trim())}`), null, 2); } catch (error) { output.textContent = `Read failed: ${error.message}`; }
});

async function loadEvidence() {
  try {
    const body = await api("/api/evidence");
    $("#artifactManifest").textContent = JSON.stringify({ local: body.local, programs: body.manifest?.programs || "run npm run artifacts:download" }, null, 2);
  } catch (error) { $("#artifactManifest").textContent = error.message; }
}

$("#loadEvidence").addEventListener("click", loadEvidence);
async function bootstrap() {
  try { await loadDemoSession(); }
  catch (error) { $("#smsResult").textContent = `Session setup failed: ${error.message}`; }
  await Promise.all([refreshMarket(), refreshLocalPosition(), loadEvidence(), refreshTwilioEvents()]);
  window.__lastmileReady = true;
}
bootstrap();
