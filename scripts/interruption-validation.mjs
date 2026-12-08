import { spawn } from "node:child_process";
import { request as httpRequest } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocket } from "ws";

const baseUrl = process.env.LASTMILE_BASE_URL || "http://127.0.0.1:8787";
const chromePath = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const chromePort = Number(process.env.CHROME_CDP_PORT || 9223);
const hostResolverRules = process.env.CHROME_HOST_RESOLVER_RULES ? ["--host-resolver-rules=" + process.env.CHROME_HOST_RESOLVER_RULES] : [];

function getJson(path) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ hostname: "127.0.0.1", port: chromePort, path }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { body += chunk; });
      response.on("end", () => { try { resolve(JSON.parse(body)); } catch (error) { reject(error); } });
    });
    req.on("error", reject);
    req.end();
  });
}

async function waitForJson(path, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { return await getJson(path); } catch { await delay(100); }
  }
  throw new Error(`Chrome CDP did not start on ${path}`);
}

class Cdp {
  constructor(url) {
    this.socket = new WebSocket(url);
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async open() {
    await new Promise((resolve, reject) => {
      this.socket.once("open", resolve);
      this.socket.once("error", reject);
    });
    this.socket.on("message", (raw) => {
      const message = JSON.parse(raw.toString());
      if (message.id && this.pending.has(message.id)) {
        const pending = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(message.error.message));
        else pending.resolve(message.result);
      }
      if (message.method) for (const listener of this.listeners.get(message.method) || []) listener(message.params || {});
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method, listener) {
    const listeners = this.listeners.get(method) || [];
    listeners.push(listener);
    this.listeners.set(method, listeners);
  }

  async evaluate(expression, awaitPromise = false) {
    const result = await this.send("Runtime.evaluate", { expression, awaitPromise, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || "browser evaluation failed");
    return result.result?.value;
  }

  close() { this.socket.close(); }
}

async function waitForText(cdp, selector, text, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await cdp.evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent || ""`);
    if (value.includes(text)) return value;
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${selector} to contain ${text}`);
}

async function setNetwork(cdp, offline) {
  await cdp.send("Network.emulateNetworkConditions", {
    offline,
    latency: 0,
    downloadThroughput: offline ? 0 : 128_000,
    uploadThroughput: offline ? 0 : 128_000,
    connectionType: offline ? "none" : "cellular3g",
  });
}

const chrome = spawn(chromePath, [
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
  "--disable-background-networking", "--remote-debugging-port=" + chromePort,
  "--user-data-dir=/private/tmp/lastmile-interrupt-cdp-" + process.pid, ...hostResolverRules, "about:blank",
], { stdio: "ignore" });

let cdp;
try {
  const target = await waitForJson("/json/list");
  const page = target.find((item) => item.type === "page");
  if (!page?.webSocketDebuggerUrl) throw new Error("Chrome page target was not available");
  cdp = new Cdp(page.webSocketDebuggerUrl);
  await cdp.open();
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Network.enable");
  await setNetwork(cdp, false);
  await cdp.send("Page.navigate", { url: baseUrl + "/?scenario=interrupted-submit" });
  await waitForText(cdp, "#executeBrowser", "Prepare", 20_000);
  const readyDeadline = Date.now() + 20_000;
  while (!(await cdp.evaluate("window.__lastmileReady === true"))) {
    if (Date.now() >= readyDeadline) throw new Error("LastMile browser application did not finish loading");
    await delay(100);
  }

  let validBody = null;
  let interruptedKey = null;
  let clientFailure = null;
  let interruptionResolve;
  const interrupted = new Promise((resolve) => { interruptionResolve = resolve; });
  await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*api/local/relay*", requestStage: "Response" }] });
  cdp.on("Fetch.requestPaused", async (params) => {
    try {
      const body = params.request.postData ? JSON.parse(params.request.postData) : null;
      if (params.request.url.startsWith(baseUrl + "/api/local/relay") && body?.idempotencyKey) {
        if (body.idempotencyKey.endsWith("-tampered")) {
          await cdp.send("Fetch.continueRequest", { requestId: params.requestId });
          return;
        }
        if (!validBody) {
          validBody = body;
          interruptedKey = body.idempotencyKey;
          await setNetwork(cdp, true);
          await cdp.send("Fetch.failRequest", { requestId: params.requestId, errorReason: "InternetDisconnected" });
          interruptionResolve();
          return;
        }
      }
      await cdp.send("Fetch.continueRequest", { requestId: params.requestId });
    } catch (error) {
      clientFailure = error instanceof Error ? error.message : String(error);
      interruptionResolve();
    }
  });

  await cdp.evaluate("window.__lastmileTestHold = true; document.querySelector('#executeBrowser').click()");
  await Promise.race([interrupted, delay(20_000).then(() => { throw new Error("timed out waiting for valid signed response interception"); })]);
  const stoppedText = await waitForText(cdp, "#browserResult", "Browser signing stopped", 20_000);
  await setNetwork(cdp, false);
  await cdp.send("Fetch.disable");

  const recovered = await cdp.evaluate(`fetch(${JSON.stringify(baseUrl + "/api/local/relay/")} + encodeURIComponent(${JSON.stringify(interruptedKey)})).then((response) => response.json())`, true);
  const retry = await cdp.evaluate(`fetch(${JSON.stringify(baseUrl + "/api/local/relay")}, { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify(validBody))} }).then((response) => response.json())`, true);
  const position = await cdp.evaluate(`fetch(${JSON.stringify(baseUrl + "/api/local/position")}).then((response) => response.json())`, true);
  console.log(JSON.stringify({
    baseUrl,
    clientConnectionInterruptedBeforeResponse: Boolean(validBody && stoppedText.includes("Browser signing stopped")),
    clientFailure,
    idempotencyKey: interruptedKey,
    recovered: { status: recovered.status, executionId: recovered.submission?.executionId, beforeBaseLots: recovered.submission?.before?.baseLots, afterBaseLots: recovered.submission?.after?.baseLots },
    identicalRetry: { duplicate: retry.duplicate === true, status: retry.status },
    currentPosition: { baseLots: position.baseLots, environment: position.environment },
  }, null, 2));
} finally {
  cdp?.close();
  chrome.kill("SIGTERM");
}
