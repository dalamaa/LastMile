const $ = (selector) => document.querySelector(selector);
const state = { side: "LONG", mode: "OPEN", online: navigator.onLine, cached: false };
const cachedStateKey = "lastmile-lite-state";
let refreshSequence = 0;

async function api(path, options = {}) {
  const response = await fetch(path, { headers: { "content-type": "application/json", ...(options.headers || {}) }, ...options });
  const body = await response.json();
  if (!response.ok || body.error) throw new Error(body.error || `Request failed (${response.status})`);
  return body;
}
function setStatus(text, kind = "") { const node = $("#orderStatus"); node.textContent = text; node.className = `order-status ${kind}`; }
function displayPosition(position, pnlUsd, riskState) {
  const lots = Number(position?.baseLots || 0);
  $("#positionSide").textContent = lots > 0 ? "Long SOL" : lots < 0 ? "Short SOL" : "No open position";
  $("#positionSize").textContent = `${Math.abs(lots / 100).toFixed(2)} SOL`;
  $("#positionPnl").textContent = Number.isFinite(pnlUsd) ? `${pnlUsd >= 0 ? "+" : "−"}$${Math.abs(pnlUsd).toFixed(2)}` : "—";
  $("#positionRisk").textContent = riskState || "—";
  $("#positionTime").textContent = `Updated ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}
function displayState(body) {
  const position = body.position || {};
  $("#balance").textContent = Number.isFinite(body.availableBalanceUsd) ? `$${body.availableBalanceUsd.toLocaleString(undefined, { maximumFractionDigits: 2 })}` : "Local demo";
  displayPosition(position, body.unrealizedPnlUsd, body.margin?.riskState);
  localStorage.setItem(cachedStateKey, JSON.stringify(body));
}
function displayMarket(body) {
  const stats = body.stats || {};
  const candidate = stats.lastPrice ?? stats.markPrice ?? stats.price ?? stats.data?.lastPrice ?? stats.data?.markPrice;
  $("#price").textContent = candidate == null ? "—" : `$${Number(candidate).toLocaleString(undefined, { maximumFractionDigits: 3 })}`;
  $("#priceState").textContent = "Live Phoenix public read";
  localStorage.setItem("lastmile-lite-market", JSON.stringify({ price: $("#price").textContent, savedAt: Date.now() }));
}
function updateConnection() {
  state.online = navigator.onLine;
  const pill = $("#connection"); pill.textContent = state.online ? "Connection available" : "Offline";
  pill.className = `pill ${state.online ? "live" : "offline"}`;
  $("#offlineNotice").hidden = state.online && !state.cached;
}
async function refresh() {
  const sequence = ++refreshSequence;
  state.cached = false; updateConnection(); $("#freshness").textContent = "Refreshing…";
  try {
    const account = await api("/api/local/client-state");
    if (sequence !== refreshSequence) return;
    displayState(account);
    try { displayMarket(await api("/api/live/market?symbol=SOL")); } catch (marketError) { $("#priceState").textContent = `Market refresh unavailable · ${marketError.message}`; }
    $("#freshness").textContent = "Live account data · just now";
  } catch (error) {
    if (sequence !== refreshSequence) return;
    state.cached = true; updateConnection();
    try { const saved = JSON.parse(localStorage.getItem(cachedStateKey)); if (saved) displayState(saved); } catch {}
    try { const market = JSON.parse(localStorage.getItem("lastmile-lite-market")); if (market) { $("#price").textContent = market.price; $("#priceState").textContent = "Cached data · not live"; } } catch {}
    $("#freshness").textContent = `Cached view · ${error.message}`;
  }
}
function base64Bytes(value) { const binary = atob(value); return Uint8Array.from(binary, (character) => character.charCodeAt(0)); }
function bytesBase64(bytes) { let binary = ""; for (const byte of bytes) binary += String.fromCharCode(byte); return btoa(binary); }
async function syntheticBrowserKey(keyDerivation) {
  const seed = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(keyDerivation)));
  const prefix = Uint8Array.from([0x30,0x2e,0x02,0x01,0x00,0x30,0x05,0x06,0x03,0x2b,0x65,0x70,0x04,0x22,0x04,0x20]);
  const pkcs8 = new Uint8Array(prefix.length + seed.length); pkcs8.set(prefix); pkcs8.set(seed, prefix.length);
  return crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, false, ["sign"]);
}
async function submit() {
  if (!navigator.onLine) { setStatus("A communication channel is required to submit an order.", "error"); return; }
  const button = $("#submit"); button.disabled = true; setStatus("Preparing and signing your order in this browser…");
  try {
    const quantity = Number($("#quantity").value); const priceLimit = Number($("#priceLimit").value);
    if (state.mode !== "CLOSE" && (!Number.isFinite(quantity) || quantity <= 0)) throw new Error("Enter a valid positive size");
    if (!Number.isFinite(priceLimit) || priceLimit <= 0) throw new Error("Enter a valid maximum price");
    const preparation = await api("/api/local/client-prepare", { method: "POST", body: JSON.stringify({ side: state.side, quantity: state.mode === "CLOSE" ? 0 : quantity, priceLimit, reduceOnly: state.mode === "REDUCE" || state.mode === "CLOSE", close: state.mode === "CLOSE" }) });
    const message = base64Bytes(preparation.messageBase64); const key = await syntheticBrowserKey(preparation.keyDerivation); const signature = new Uint8Array(await crypto.subtle.sign("Ed25519", key, message));
    const wire = new Uint8Array(1 + signature.length + message.length); wire[0] = 1; wire.set(signature, 1); wire.set(message, 65);
    const submitted = await api("/api/local/relay", { method: "POST", body: JSON.stringify({ requestId: preparation.requestId, idempotencyKey: preparation.requestId, signedTransactionBase64: bytesBase64(wire) }) });
    const recovered = await api(`/api/local/relay/${encodeURIComponent(preparation.requestId)}`);
    const after = submitted.submission?.after;
    if (after) displayPosition(after, Number(after.unrealizedPnlQuoteLots) / 1_000_000, after.riskState?.label);
    setStatus(`Confirmed locally · ${submitted.submission?.executionId || recovered.submission?.executionId || "receipt recovered"}\n${after ? "Position state updated." : "Receipt recovered; refresh for state."}`, "success");
    await refresh();
  } catch (error) { setStatus(`Order not submitted · ${error.message}`, "error"); }
  finally { button.disabled = false; }
}
function chooseSide(event) { state.side = event.currentTarget.dataset.side; document.querySelectorAll(".order-side").forEach((button) => button.classList.toggle("active", button === event.currentTarget)); state.mode = "OPEN"; }
function manage(mode) { state.mode = mode; setStatus(mode === "CLOSE" ? "Close selected. Submit to sign the position-reducing transaction." : "Reduce selected. Enter a size, then submit."); }
$("#submit").addEventListener("click", submit); $("#refresh").addEventListener("click", refresh); $("#reduce").addEventListener("click", () => manage("REDUCE")); $("#close").addEventListener("click", () => manage("CLOSE")); document.querySelectorAll(".order-side").forEach((button) => button.addEventListener("click", chooseSide));
window.addEventListener("online", () => { updateConnection(); refresh(); }); window.addEventListener("offline", updateConnection);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
try { const saved = JSON.parse(localStorage.getItem(cachedStateKey)); if (saved) { displayState(saved); state.cached = true; } } catch {}
updateConnection(); refresh();
