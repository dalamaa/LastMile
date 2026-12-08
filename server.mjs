import { createReadStream } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "node:http";
import { extname, join, normalize, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { ExecutionGateway, parseSmsCommand } from "./src/gateway.mjs";
import { PhoenixLiveApi } from "./src/phoenix-api.mjs";
import { PhoenixLocalEngine } from "./src/phoenix-local.mjs";
import { SignedTransactionRelay } from "./src/relay.mjs";
import { parseTwilioForm, redactSmsCommand, sendTwilioReply, twilioMessageKey, twimlResponse, verifySixDigitPin, verifyTwilioSignature } from "./src/twilio.mjs";

const root = fileURLToPath(new URL(".", import.meta.url));
const publicDir = join(root, "public");
const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || "127.0.0.1";
const liveApi = new PhoenixLiveApi();
const relayStatePath = join(root, ".lastmile-state", "relay.json");
const visitorStateDir = join(root, ".lastmile-state", "visitors");
const smsStatePath = join(root, ".lastmile-state", "sms-events.json");
const visitors = new Map();
const smsEvents = new Map();
let smsStateLoad;
const smsAuthFailures = new Map();
const smsExecutionQueues = new Map();
const twilioAccountId = createHash("sha256").update("lastmile-twilio-demo-account").digest("hex").slice(0, 32);
let twilioDemoAccount;
const rateBuckets = new Map();
const VISITOR_TTL_MS = 60 * 60 * 1000;
const MAX_VISITORS = 64;
const RATE_WINDOW_MS = 60 * 1000;
const RATE_LIMIT = 180;
const SMS_AUTH_WINDOW_MS = 15 * 60 * 1000;
const SMS_AUTH_FAILURE_LIMIT = 5;

function jsonSafe(value) {
  return JSON.parse(JSON.stringify(value, (_, entry) => typeof entry === "bigint" ? entry.toString() : entry));
}

function sendJson(response, status, value) {
  const body = JSON.stringify(jsonSafe(value));
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body),
  });
  response.end(body);
}

function sendError(response, status, error) {
  sendJson(response, status, { error: error instanceof Error ? error.message : String(error) });
}

function validVisitorId(value) {
  return typeof value === "string" && /^[a-f0-9]{32}$/.test(value) ? value : null;
}

function cookieVisitorId(request) {
  const cookies = request.headers.cookie || "";
  const match = cookies.match(/(?:^|;\s*)lastmile_demo=([a-f0-9]{32})(?:;|$)/i);
  return validVisitorId(match?.[1]?.toLowerCase());
}

function newVisitorId() {
  return randomBytes(16).toString("hex");
}

function createVisitor(id) {
  const engine = new PhoenixLocalEngine();
  const statePath = join(visitorStateDir, id);
  const gateway = new ExecutionGateway({
    localEngine: engine,
    liveApi,
    statePath: join(statePath, "gateway.json"),
    smsCapability: `DEMO-${randomBytes(8).toString("hex").toUpperCase()}`,
  });
  const localRelay = new SignedTransactionRelay({
    statePath: join(statePath, "client-relay.json"),
    send: (signedTransactionBase64, { requestId }) => engine.executeClientSigned({ requestId, signedTransactionBase64 }),
  });
  return { id, engine, gateway, localRelay, statePath, createdAt: Date.now(), lastAccessAt: Date.now() };
}

function visitorContext(request, response) {
  const requested = cookieVisitorId(request);
  const id = requested || newVisitorId();
  const now = Date.now();
  for (const [staleId, staleVisitor] of visitors) {
    if (now - staleVisitor.lastAccessAt > VISITOR_TTL_MS) visitors.delete(staleId);
  }
  let visitor = visitors.get(id);
  if (!visitor) {
    visitor = createVisitor(id);
    visitors.set(id, visitor);
  }
  visitor.lastAccessAt = now;
  if (!requested) {
    const secure = request.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
    response.setHeader("Set-Cookie", `lastmile_demo=${id}; Max-Age=3600; Path=/; HttpOnly; SameSite=Lax${secure}`);
  }
  while (visitors.size > MAX_VISITORS) {
    const oldest = [...visitors.values()].sort((a, b) => a.lastAccessAt - b.lastAccessAt)[0];
    if (!oldest || oldest.id === id) break;
    visitors.delete(oldest.id);
  }
  return visitor;
}

function allowRequest(request, response) {
  // The public deployment is behind the dedicated Nginx vhost, which
  // forwards the client address in X-Real-IP. The container is published
  // only on loopback, so this header cannot be supplied by an untrusted
  // public client in production.
  const key = request.headers["x-real-ip"] || request.socket.remoteAddress || "unknown";
  const now = Date.now();
  const current = rateBuckets.get(key);
  const bucket = !current || now - current.startedAt >= RATE_WINDOW_MS ? { startedAt: now, count: 0 } : current;
  bucket.count += 1;
  rateBuckets.set(key, bucket);
  if (bucket.count <= RATE_LIMIT) return true;
  response.writeHead(429, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "retry-after": "60" });
  response.end(JSON.stringify({ error: "rate limit exceeded", retryAfterSeconds: 60 }));
  return false;
}

async function resetVisitor(visitor) {
  await loadSmsEvents();
  visitors.delete(visitor.id);
  for (const [eventKey, event] of smsEvents) {
    if (event.visitorId === visitor.id) smsEvents.delete(eventKey);
  }
  await Promise.all([
    unlink(join(visitor.statePath, "gateway.json")).catch(() => {}),
    unlink(join(visitor.statePath, "client-relay.json")).catch(() => {}),
    persistSmsEvents(),
  ]);
}

async function requestBody(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (Buffer.byteLength(body) > 32_000) throw new Error("request body too large");
  }
  return body;
}

async function bodyJson(request) {
  const body = await requestBody(request);
  if (!body) return {};
  return JSON.parse(body);
}

async function loadSmsEvents() {
  if (!smsStateLoad) {
    smsStateLoad = (async () => {
      try {
        const parsed = JSON.parse(await readFile(smsStatePath, "utf8"));
        for (const record of parsed.events || []) {
          // Do not carry forward records from the retired transport adapters.
          if (record?.transport === "twilio" && record?.eventKey) smsEvents.set(record.eventKey, record);
        }
      } catch {
        // A first run has no inbound SMS state. Read-only startup stays available.
      }
    })();
  }
  await smsStateLoad;
}

let smsPersistChain = Promise.resolve();
function persistSmsEvents() {
  smsPersistChain = smsPersistChain.catch(() => {}).then(async () => {
    await mkdir(join(root, ".lastmile-state"), { recursive: true });
    const records = [...smsEvents.values()].slice(-200);
    await writeFile(smsStatePath, `${JSON.stringify({ events: records }, null, 2)}\n`);
  });
  return smsPersistChain;
}

function publicSmsEvent(event) {
  const reply = event.reply
    ? {
        status: event.reply.status,
        hint: event.reply.hint,
        reason: event.reply.reason,
        error: event.reply.status === "failed" ? "outbound confirmation failed" : undefined,
      }
    : undefined;
  return {
    transport: event.transport,
    eventKey: event.eventKey,
    sender: "redacted",
    receivedAt: event.receivedAt,
    command: redactSmsCommand(event.command),
    interpretation: event.interpretation,
    status: event.status,
    error: event.error,
    before: event.before,
    after: event.after,
    receipt: event.receipt,
    reply,
    processedAt: event.processedAt,
    senderVerified: event.senderVerified === true,
    pinValidated: event.pinValidated === true,
    signatureVerified: event.signatureVerified === true,
  };
}

function findVisitorForSms(parsed) {
  if (!parsed?.authorization) return null;
  for (const visitor of visitors.values()) {
    if (visitor.gateway.smsCapability === parsed.authorization) return visitor;
  }
  return null;
}

function twilioAccount() {
  if (!twilioDemoAccount) {
    twilioDemoAccount = createVisitor(twilioAccountId);
    visitors.set(twilioDemoAccount.id, twilioDemoAccount);
  }
  twilioDemoAccount.lastAccessAt = Date.now();
  return twilioDemoAccount;
}

function twilioCommandExpansion(raw, account) {
  const text = String(raw || "").trim();
  const trade = text.match(/^(LONG|SHORT|REDUCE|CLOSE)\s+SOL(?:\s+((?:0|[1-9]\d*)(?:\.\d+)?))?\s+PIN\s+(\d{6})$/i);
  const read = text.match(/^(PRICE SOL|POS|STATUS)\s+PIN\s+(\d{6})$/i);
  if (!trade && !read) return null;
  const pin = (trade || read)[trade ? 3 : 2];
  if (read) return `${read[1]} AUTH ${account.gateway.smsCapability} PIN ${pin}`;
  const [, action, quantity] = trade;
  if ((action === "LONG" || action === "SHORT" || action === "REDUCE") && !quantity) {
    throw new Error(`${action} requires a quantity`);
  }
  const priceLimit = process.env.TWILIO_PRICE_LIMIT || "200";
  const ttlSeconds = Math.min(Math.max(Number(process.env.TWILIO_COMMAND_TTL_SECONDS || 300), 60), 900);
  if (!Number.isFinite(Number(priceLimit)) || Number(priceLimit) <= 0) throw new Error("configured SMS price protection is invalid");
  return `${action} SOL${quantity ? ` ${quantity}` : ""} AT ${priceLimit} AUTH ${account.gateway.smsCapability} EXP ${Math.floor(Date.now() / 1000) + ttlSeconds} PIN ${pin}`;
}

function senderFailureKey(sender) {
  return createHash("sha256").update(String(sender || "missing")).digest("hex");
}

function authBlocked(sender) {
  const key = senderFailureKey(sender);
  const current = smsAuthFailures.get(key);
  if (!current || Date.now() - current.startedAt >= SMS_AUTH_WINDOW_MS) {
    smsAuthFailures.delete(key);
    return false;
  }
  return current.count >= SMS_AUTH_FAILURE_LIMIT;
}

function recordAuthFailure(sender) {
  const key = senderFailureKey(sender);
  const now = Date.now();
  const current = smsAuthFailures.get(key);
  const entry = !current || now - current.startedAt >= SMS_AUTH_WINDOW_MS
    ? { startedAt: now, count: 0 }
    : current;
  entry.count += 1;
  smsAuthFailures.set(key, entry);
}

function authenticateTwilioSender(payload) {
  const sender = String(payload.From || "").trim();
  const registeredSender = process.env.TWILIO_ALLOWED_FROM;
  const pin = String(payload.Body || "").match(/(?:^|\s)PIN\s+(\d{6})\s*$/i)?.[1];
  const senderMatches = /^\+\d{8,15}$/.test(sender) && sender === registeredSender;
  const pinMatches = Boolean(pin && verifySixDigitPin(pin, process.env.TWILIO_PIN_HASH));
  const failure = (message) => {
    const error = new Error(message);
    error.senderVerified = senderMatches;
    error.pinValidated = pinMatches;
    return error;
  };
  if (authBlocked(sender)) throw failure("SMS authentication temporarily blocked");
  if (!senderMatches || !pinMatches) {
    recordAuthFailure(sender);
    throw failure("SMS authentication failed");
  }
  smsAuthFailures.delete(senderFailureKey(sender));
  return { senderVerified: senderMatches, pinValidated: pinMatches };
}

function smsReplyMessage(event) {
  if (event.status === "read") {
    const position = event.after?.baseLots == null ? "position read" : `position ${event.after.baseLots} base lots`;
    return `LastMile ${position}.`;
  }
  if (event.status === "confirmed") {
    const after = event.receipt?.after;
    const position = after?.baseLots == null ? "position updated" : `position ${after.baseLots} base lots`;
    return `LastMile confirmed: ${redactSmsCommand(event.command).split(" AUTH ")[0]}; ${position}. Receipt ${event.receipt?.executionId || event.eventKey}`.slice(0, 480);
  }
  if (event.status === "duplicate") return `LastMile duplicate ignored. Receipt ${event.receipt?.executionId || event.eventKey}`.slice(0, 480);
  return `LastMile rejected: ${String(event.error || "execution failed").slice(0, 380)}`;
}

async function processTwilioEvent(event, payload, visitor) {
  try {
    const result = await visitor.gateway.handleSms(event.executionCommand || event.command);
    event.gatewayResult = jsonSafe(result);
    event.status = result.duplicate ? "duplicate" : result.kind === "read" ? "read" : result.status || "failed-known";
    event.receipt = result.receipt || (result.status === "confirmed" ? result : undefined);
    event.before = event.receipt?.before;
    event.after = event.receipt?.after;
    if (result.kind === "read") {
      event.after = result.result?.local || result.result;
      event.receipt = { mode: "read", confirmed: true };
    }
    event.processedAt = new Date().toISOString();
    if (process.env.TWILIO_SEND_REPLY === "1") {
      try {
        event.reply = await sendTwilioReply({
          accountSid: process.env.TWILIO_ACCOUNT_SID,
          authToken: process.env.TWILIO_AUTH_TOKEN,
          to: payload.From,
          from: payload.To,
          message: smsReplyMessage(event),
        });
      } catch (error) {
        event.reply = { status: "failed", error: error instanceof Error ? error.message : String(error) };
      }
    } else {
      event.reply = { status: "not-requested", hint: "Set TWILIO_SEND_REPLY=1 to enable outbound confirmation; it may incur SMS charges" };
    }
  } catch (error) {
    event.status = "rejected";
    event.error = error instanceof Error ? error.message : String(error);
    event.processedAt = new Date().toISOString();
  }
  await persistSmsEvents();
}

function enqueueTwilioEvent(event, payload, visitor) {
  const previous = smsExecutionQueues.get(visitor.id) || Promise.resolve();
  const current = previous
    .catch(() => {})
    .then(() => processTwilioEvent(event, payload, visitor))
    .catch(async (error) => {
      event.status = "rejected";
      event.error = error instanceof Error ? error.message : String(error);
      event.processedAt = new Date().toISOString();
      await persistSmsEvents();
    });
  smsExecutionQueues.set(visitor.id, current);
  current.finally(() => {
    if (smsExecutionQueues.get(visitor.id) === current) smsExecutionQueues.delete(visitor.id);
  }).catch(() => {});
}

function sendTwiml(response, status, message = "") {
  const body = twimlResponse(message);
  response.writeHead(status, {
    "content-type": "application/xml; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body),
  });
  response.end(body);
}

async function handleTwilioWebhook(request, response) {
  if (!allowRequest(request, response)) return;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  if (!authToken || !process.env.TWILIO_ALLOWED_FROM || !process.env.TWILIO_PIN_HASH) {
    return sendTwiml(response, 503, "LastMile Twilio authentication is not configured.");
  }
  const rawBody = await requestBody(request);
  let params;
  let payload;
  try {
    ({ params, payload } = parseTwilioForm(rawBody));
    verifyTwilioSignature({
      url: process.env.TWILIO_WEBHOOK_URL || "https://lastmile.penipex.com/api/sms/twilio/webhook",
      params,
      signature: request.headers["x-twilio-signature"],
      authToken,
    });
  } catch (error) {
    return sendTwiml(response, 403, "");
  }
  let eventKey;
  try {
    eventKey = twilioMessageKey(payload);
  } catch (error) {
    return sendTwiml(response, 400, "");
  }
  await loadSmsEvents();
  const existing = smsEvents.get(eventKey);
  if (existing) return sendTwiml(response, 200, "");

  const event = {
    transport: "twilio",
    eventKey,
    sender: "redacted",
    senderVerified: false,
    pinValidated: false,
    receivedAt: new Date().toISOString(),
    command: payload.Body.trim(),
    status: "processing",
    signatureVerified: true,
    acceptedAt: new Date().toISOString(),
  };
  let parsed;
  let visitor;
  try {
    Object.assign(event, authenticateTwilioSender(payload));
    const expandedCommand = twilioCommandExpansion(event.command, twilioAccount());
    if (expandedCommand) {
      event.executionCommand = expandedCommand;
      visitor = twilioAccount();
    }
    parsed = parseSmsCommand(event.executionCommand || event.command);
    event.interpretation = parsed.kind === "trade"
      ? `${parsed.action} ${parsed.symbol}`
      : parsed.kind === "position" ? "POSITION READ" : parsed.kind === "price" ? "PRICE READ" : "STATUS READ";
    if (!visitor) visitor = findVisitorForSms(parsed);
    if (!visitor) throw new Error("no active demo session matches this SMS authorization capability");
  } catch (error) {
    if (typeof error?.senderVerified === "boolean") event.senderVerified = error.senderVerified;
    if (typeof error?.pinValidated === "boolean") event.pinValidated = error.pinValidated;
    event.status = "rejected";
    event.error = error instanceof Error ? error.message : String(error);
    event.processedAt = new Date().toISOString();
  }
  if (visitor) event.visitorId = visitor.id;
  smsEvents.set(eventKey, event);
  await persistSmsEvents();
  if (visitor) enqueueTwilioEvent(event, payload, visitor);
  return sendTwiml(response, 200, "");
}

async function solanaRpc(method, params) {
  const rpcUrl = process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
  const result = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await result.json();
  if (body.error) throw new Error(`${body.error.code}: ${body.error.message}`);
  return body.result;
}

const relay = new SignedTransactionRelay({
  statePath: relayStatePath,
  send: (signedTransactionBase64) => solanaRpc("sendTransaction", [signedTransactionBase64, { encoding: "base64", skipPreflight: false, maxRetries: 3 }]),
  readStatus: async (signature) => (await solanaRpc("getSignatureStatuses", [[signature], { searchTransactionHistory: true }]))?.value?.[0],
});
async function handleApi(request, response, url, visitor) {
  if (!allowRequest(request, response)) return;
  const { engine, gateway, localRelay } = visitor;
  if (url.pathname === "/api/sms/events" && request.method === "GET") {
    await loadSmsEvents();
    const events = [...smsEvents.values()]
      .filter((event) => event.visitorId === visitor.id || event.visitorId === twilioAccountId || !event.visitorId)
      .slice(-20)
      .reverse()
      .map(publicSmsEvent);
    return sendJson(response, 200, { events, visitorId: visitor.id, carrierDelivery: "Twilio signed inbound webhook; sender numbers are redacted in this public proof." });
  }
  if (url.pathname === "/api/demo/session" && request.method === "GET") {
    return sendJson(response, 200, { visitorId: visitor.id, smsCapability: gateway.smsCapability, environment: "authentic-local-litesvm", mainnetSubmitEnabled: process.env.ENABLE_MAINNET_SUBMIT === "1" });
  }
  if (url.pathname === "/api/demo/reset" && request.method === "POST") {
    await resetVisitor(visitor);
    return sendJson(response, 200, { reset: true, message: "visitor-isolated demo state reset; reload the page to create a fresh fixture" });
  }
  if (url.pathname === "/api/health" && request.method === "GET") {
    return sendJson(response, 200, { ok: true, service: "lastmile-gateway", local: await engine.status(), relay: { mainnetSubmitEnabled: process.env.ENABLE_MAINNET_SUBMIT === "1" }, visitorIsolation: true, rateLimit: `${RATE_LIMIT} requests per ${RATE_WINDOW_MS / 1000}s per source` });
  }
  if (url.pathname === "/api/evidence" && request.method === "GET") {
    let manifest = null;
    try { manifest = JSON.parse(await readFile(join(engine.artifactDir, "manifest.json"), "utf8")); } catch { /* artifact download is optional until local demo */ }
    return sendJson(response, 200, {
      local: await engine.status(),
      manifest,
      sdk: "@ellipsis-labs/rise 0.14.1",
      harness: "@ellipsis-labs/rise/litesvm + litesvm 1.6.3",
      mainnetProgram: "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih",
      auth: "browser proof signs a complete synthetic taker1 transaction locally; legacy local button uses server-side synthetic taker0 signing; production path requires owner-signed transaction or scoped permission setup; relay never receives an owner key",
      sms: "Twilio signed carrier webhook is implemented; execution remains authentic local LiteSVM with mainnet submission disabled",
    });
  }
  if (url.pathname === "/api/live/markets" && request.method === "GET") return sendJson(response, 200, await liveApi.markets());
  if (url.pathname === "/api/live/market" && request.method === "GET") return sendJson(response, 200, await liveApi.market(url.searchParams.get("symbol") || "SOL"));
  if (url.pathname === "/api/live/position" && request.method === "GET") return sendJson(response, 200, await liveApi.position(url.searchParams.get("authority")));
  if (url.pathname === "/api/local/position" && request.method === "GET") return sendJson(response, 200, { environment: "authentic-local-litesvm", visitorId: visitor.id, ...await engine.position() });
  if (url.pathname === "/api/local/client-state" && request.method === "GET") return sendJson(response, 200, { visitorId: visitor.id, ...await engine.clientState() });
  if (url.pathname === "/api/local/direct" && request.method === "POST") {
    const payload = await bodyJson(request);
    return sendJson(response, 200, await engine.executeDirect(payload));
  }
  if (url.pathname === "/api/local/client-prepare" && request.method === "POST") {
    return sendJson(response, 200, await engine.prepareClientSigned(await bodyJson(request)));
  }
  if (url.pathname === "/api/local/relay" && request.method === "POST") {
    const result = await localRelay.submit(await bodyJson(request), { enabled: true });
    const requestedHold = Number(request.headers["x-lastmile-test-hold"] || url.searchParams.get("hold") || 0);
    const holdMs = process.env.LASTMILE_TEST_MODE === "1" && Number.isFinite(requestedHold) ? Math.min(Math.max(requestedHold, 0), 5_000) : 0;
    if (holdMs) await delay(holdMs);
    return sendJson(response, 200, result);
  }
  if (url.pathname.startsWith("/api/local/relay/") && request.method === "GET") {
    return sendJson(response, 200, await localRelay.status(decodeURIComponent(url.pathname.slice("/api/local/relay/".length))));
  }
  if (url.pathname === "/api/local/delegated-replay" && request.method === "POST") {
    return sendJson(response, 200, await engine.demonstratePermissionExhaustion());
  }
  if (url.pathname === "/api/sms/command" && request.method === "POST") {
    const payload = await bodyJson(request);
    const expandedCommand = twilioCommandExpansion(payload.command, twilioAccount());
    const target = expandedCommand ? twilioAccount() : gateway;
    return sendJson(response, 200, await target.handleSms(expandedCommand || payload.command));
  }
  if (url.pathname === "/api/sms/webhook" && request.method === "POST") {
    const configuredSecret = process.env.SMS_WEBHOOK_SECRET;
    const suppliedSecret = request.headers["x-lastmile-sms-secret"] || url.searchParams.get("secret");
    if (!configuredSecret || suppliedSecret !== configuredSecret) return sendJson(response, 401, { error: "SMS webhook authentication failed" });
    const payload = await bodyJson(request);
    const sessionId = validVisitorId(request.headers["x-lastmile-demo-session"] || url.searchParams.get("session") || payload.session);
    const target = sessionId ? visitors.get(sessionId) : null;
    if (!target) return sendJson(response, 400, { error: "SMS webhook requires an active visitor session", hint: "Use the visitorId from GET /api/demo/session as x-lastmile-demo-session or session" });
    const command = payload.message || payload.text || payload.payload?.message;
    return sendJson(response, 200, await target.gateway.handleSms(command));
  }
  if (url.pathname === "/api/receipts" && request.method === "GET") return sendJson(response, 200, { receipts: await gateway.list(), relay: await relay.list(), clientRelay: await localRelay.list(), visitorId: visitor.id });
  if (url.pathname === "/api/relay" && request.method === "POST") return sendJson(response, 200, await relay.submit(await bodyJson(request), { enabled: process.env.ENABLE_MAINNET_SUBMIT === "1" }));
  if (url.pathname.startsWith("/api/relay/") && request.method === "GET") return sendJson(response, 200, await relay.status(decodeURIComponent(url.pathname.slice("/api/relay/".length))));
  sendJson(response, 404, { error: "API route not found" });
}

const mime = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json; charset=utf-8" };

async function handleStatic(request, response, url) {
  const routeFiles = {
    "/": "/marketing.html",
    "/index.html": "/marketing.html",
    "/setup": "/setup.html",
    "/lite": "/lite.html",
    "/sms": "/sms.html",
    "/demo": "/index.html",
    "/developers": "/developers.html",
  };
  const pathname = routeFiles[url.pathname] || url.pathname;
  const target = normalize(join(publicDir, pathname));
  if (!target.startsWith(publicDir) || relative(publicDir, target).startsWith("..")) return sendError(response, 403, "forbidden");
  try {
    const info = await stat(target);
    if (!info.isFile()) throw new Error("not a file");
    const cacheControl = pathname.endsWith(".html") || pathname === "/sw.js" ? "no-cache" : "public, max-age=3600";
    const etag = `W/\"${info.size.toString(16)}-${Math.trunc(info.mtimeMs).toString(16)}\"`;
    if (request.headers["if-none-match"] === etag) {
      response.writeHead(304, { etag, "cache-control": cacheControl });
      response.end();
      return;
    }
    response.writeHead(200, { etag, "content-type": mime[extname(target)] || "application/octet-stream", "cache-control": cacheControl });
    createReadStream(target).pipe(response);
  } catch {
    sendError(response, 404, "not found");
  }
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
    if (url.pathname === "/api/sms/twilio/webhook" && request.method === "POST") await handleTwilioWebhook(request, response);
    else if (url.pathname.startsWith("/api/")) await handleApi(request, response, url, visitorContext(request, response));
    else await handleStatic(request, response, url);
  } catch (error) {
    sendError(response, 400, error);
  }
});

server.listen(port, host, () => {
  console.log(`LastMile gateway: http://${host}:${port}`);
  console.log(`Local artifacts: ${join(root, "artifacts")}`);
  console.log(`Visitor isolation: enabled (${MAX_VISITORS} in-memory sessions, ${VISITOR_TTL_MS / 60000} minute TTL)`);
  console.log(`API rate limit: ${RATE_LIMIT} requests per ${RATE_WINDOW_MS / 1000}s per source`);
  console.log(`Mainnet submit: ${process.env.ENABLE_MAINNET_SUBMIT === "1" ? "enabled" : "disabled (safe default)"}`);
});
