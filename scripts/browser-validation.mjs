import { spawn } from "node:child_process";
import { request as httpRequest } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocket } from "ws";

const baseUrl = process.env.LASTMILE_BASE_URL || "http://127.0.0.1:8787";
const chromePath = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const chromePort = Number(process.env.CHROME_CDP_PORT || 9222);
const hostResolverRules = process.env.CHROME_HOST_RESOLVER_RULES ? ["--host-resolver-rules=" + process.env.CHROME_HOST_RESOLVER_RULES] : [];

function getJson(path) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ hostname: "127.0.0.1", port: chromePort, path }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { body += chunk; });
      response.on("end", () => {
        try { resolve(JSON.parse(body)); } catch (error) { reject(error); }
      });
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
  throw new Error("Chrome CDP did not start on " + path);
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

  close() {
    this.socket.close();
  }
}

function tracker(cdp) {
  let capturing = false;
  let requests = new Map();
  let inflight = new Set();
  cdp.on("Network.requestWillBeSent", ({ requestId, request, type }) => {
    if (!capturing) return;
    inflight.add(requestId);
    requests.set(requestId, { url: request.url, type: type || "Other", method: request.method, requestBodyBytes: Buffer.byteLength(request.postData || ""), bodyBytes: 0, encodedBytes: 0, status: null, failed: null });
  });
  cdp.on("Network.responseReceived", ({ requestId, response }) => {
    const item = requests.get(requestId);
    if (item) { item.status = response.status; item.mimeType = response.mimeType; }
  });
  cdp.on("Network.dataReceived", ({ requestId, dataLength, encodedDataLength }) => {
    const item = requests.get(requestId);
    if (item) { item.bodyBytes += dataLength || 0; item.encodedBytes += encodedDataLength || 0; }
  });
  cdp.on("Network.loadingFinished", ({ requestId, encodedDataLength }) => {
    const item = requests.get(requestId);
    if (item) item.encodedBytes = Math.max(item.encodedBytes, encodedDataLength || 0);
    inflight.delete(requestId);
  });
  cdp.on("Network.loadingFailed", ({ requestId, errorText }) => {
    const item = requests.get(requestId);
    if (item) item.failed = errorText;
    inflight.delete(requestId);
  });
  return {
    start() { requests = new Map(); inflight = new Set(); capturing = true; return performance.now(); },
    async waitForIdle(timeoutMs = 30_000) {
      const deadline = Date.now() + timeoutMs;
      while (inflight.size && Date.now() < deadline) await delay(50);
      if (inflight.size) throw new Error("Timed out waiting for browser network idle");
    },
    stop(started) {
      capturing = false;
      const resources = [...requests.values()].filter((item) => item.url.startsWith(baseUrl) && !item.url.endsWith("/favicon.ico")).map((item) => ({ ...item }));
      return {
        elapsedMs: Math.round((performance.now() - started) * 100) / 100,
        resources,
        bodyBytes: resources.reduce((total, item) => total + item.bodyBytes, 0),
        encodedBytes: resources.reduce((total, item) => total + item.encodedBytes, 0),
        requestBodyBytes: resources.reduce((total, item) => total + item.requestBodyBytes, 0),
        successful: resources.filter((item) => item.status >= 200 && item.status < 400 && !item.failed).length,
        failed: resources.filter((item) => item.failed || item.status >= 400).length,
      };
    },
  };
}

async function waitForText(cdp, selector, text, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await cdp.evaluate("document.querySelector(" + JSON.stringify(selector) + ")?.textContent || \"\"");
    if (value.includes(text)) return value;
    await delay(100);
  }
  throw new Error("Timed out waiting for " + selector + " to contain " + text);
}

async function waitForElement(cdp, selector, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await cdp.evaluate("document.querySelector(" + JSON.stringify(selector) + ") !== null")) return;
    await delay(100);
  }
  const location = await cdp.evaluate("location.href");
  const body = await cdp.evaluate("document.body?.innerText?.slice(0, 500) || \"\"");
  throw new Error("Timed out waiting for " + selector + " at " + location + ": " + body);
}

async function waitForReady(cdp, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await cdp.evaluate("window.__lastmileReady === true")) return;
    await delay(100);
  }
  throw new Error("LastMile browser application did not finish loading");
}

async function setNetwork(cdp, { offline = false, latency = 0, kbps = 1024 }) {
  await cdp.send("Network.emulateNetworkConditions", {
    offline,
    latency,
    downloadThroughput: offline ? 0 : Math.round((kbps * 1000) / 8),
    uploadThroughput: offline ? 0 : Math.round((kbps * 1000) / 8),
    connectionType: offline ? "none" : "cellular3g",
  });
}

const chrome = spawn(chromePath, [
  "--headless=new",
  "--disable-gpu",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-background-networking",
  "--remote-debugging-port=" + chromePort,
  "--user-data-dir=/private/tmp/lastmile-cdp-" + process.pid,
  ...hostResolverRules,
  "about:blank",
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
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  const network = tracker(cdp);

  async function pageScenario(label, conditions, settleMs = 4_000) {
    await setNetwork(cdp, conditions);
    await cdp.send("Network.clearBrowserCache");
    await cdp.send("Network.clearBrowserCookies");
    const started = network.start();
    const navigation = await cdp.send("Page.navigate", { url: baseUrl + "/?scenario=" + encodeURIComponent(label) });
    if (navigation.errorText) throw new Error(navigation.errorText);
    await waitForElement(cdp, "#executeBrowser");
    await waitForReady(cdp);
    await delay(settleMs);
    await network.waitForIdle();
    const load = network.stop(started);

    const workflowStarted = network.start();
    await cdp.evaluate("document.querySelector('#executeBrowser').click()");
    let workflow;
    try {
      const resultText = await waitForText(cdp, "#browserResult", "browserSigned", 45_000);
      await network.waitForIdle();
      workflow = { ...network.stop(workflowStarted), completed: true, resultText: JSON.parse(resultText) };
    } catch (error) {
      workflow = { ...network.stop(workflowStarted), completed: false, browserResult: await cdp.evaluate("document.querySelector('#browserResult')?.textContent || \"\""), error: error instanceof Error ? error.message : String(error) };
    }
    return { label, conditions, load, workflow };
  }

  const scenarios = [];
  const requestedScenarios = [128, 64, 16].map((kbps) => [String(kbps) + "kbps", { kbps, latency: 0 }]);
  requestedScenarios.push(["high-latency", { kbps: 1024, latency: 1200 }]);
  const scenarioLimit = Number(process.env.SCENARIO_LIMIT || requestedScenarios.length);
  for (const [label, conditions] of requestedScenarios.slice(0, scenarioLimit)) scenarios.push(await pageScenario(label, conditions));

  await setNetwork(cdp, { kbps: 1024, latency: 0 });
  const onlineStarted = network.start();
  await cdp.evaluate("fetch(" + JSON.stringify(baseUrl + "/api/local/position") + ").then((response) => response.json())", true);
  await network.waitForIdle();
  const online = network.stop(onlineStarted);
  await setNetwork(cdp, { offline: true });
  const offlineStarted = network.start();
  const offlineResult = await cdp.evaluate("fetch(" + JSON.stringify(baseUrl + "/api/local/position") + ").then(() => \"unexpected-success\").catch((error) => error.name + \":\" + error.message)", true);
  await network.waitForIdle();
  const offline = { ...network.stop(offlineStarted), completed: offlineResult === "unexpected-success", result: offlineResult };
  await setNetwork(cdp, { kbps: 1024, latency: 0 });
  const reconnectStarted = network.start();
  const reconnectResult = await cdp.evaluate("fetch(" + JSON.stringify(baseUrl + "/api/local/position") + ").then((response) => response.json()).then((body) => body.environment)", true);
  await network.waitForIdle();
  const reconnect = { ...network.stop(reconnectStarted), completed: reconnectResult === "authentic-local-litesvm", result: reconnectResult };

  const report = { baseUrl, browser: "Google Chrome headless via CDP Network.emulateNetworkConditions", accounting: "bodyBytes=dataLength; encodedBytes=CDP encodedDataLength; request body bytes are counted separately", scenarios, interruption: { online, offline, reconnect } };
  if (process.env.SUMMARY_ONLY === "1") {
    const compact = (item) => ({
      label: item.label,
      conditions: item.conditions,
      load: { elapsedMs: item.load.elapsedMs, bodyBytes: item.load.bodyBytes, encodedBytes: item.load.encodedBytes, successful: item.load.successful, failed: item.load.failed },
      workflow: { elapsedMs: item.workflow.elapsedMs, bodyBytes: item.workflow.bodyBytes, encodedBytes: item.workflow.encodedBytes, requestBodyBytes: item.workflow.requestBodyBytes, successful: item.workflow.successful, failed: item.workflow.failed, completed: item.workflow.completed, resultText: item.workflow.resultText, browserResult: item.workflow.browserResult, error: item.workflow.error },
    });
    console.log(JSON.stringify({ baseUrl, browser: report.browser, accounting: report.accounting, scenarios: scenarios.map(compact), interruption: report.interruption }, null, 2));
  } else {
    console.log(JSON.stringify(report, null, 2));
  }
} finally {
  cdp?.close();
  chrome.kill("SIGTERM");
}
