const baseUrl = process.env.LASTMILE_BASE_URL || "http://127.0.0.1:8787";

async function request(path, options = {}) {
  const started = performance.now();
  const requestBodyBytes = options.body ? Buffer.byteLength(options.body) : 0;
  try {
    const response = await fetch(`${baseUrl}${path}`, options);
    const chunks = [];
    let bytes = 0;
    if (response.body) {
      for await (const chunk of response.body) {
        const buffer = Buffer.from(chunk);
        chunks.push(buffer);
        bytes += buffer.length;
      }
    }
    const body = Buffer.concat(chunks).toString("utf8");
    let json = null;
    try { json = JSON.parse(body); } catch { /* static asset */ }
    return {
      path,
      method: options.method || "GET",
      status: response.status,
      requestBodyBytes,
      responseBodyBytes: bytes,
      elapsedMs: Math.round((performance.now() - started) * 100) / 100,
      etag: response.headers.get("etag"),
      json,
    };
  } catch (error) {
    return { path, method: options.method || "GET", requestBodyBytes, error: error instanceof Error ? error.message : String(error) };
  }
}

const jsonOptions = (body) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const cold = [];
for (const path of ["/", "/styles.css", "/app.js"]) cold.push(await request(path));
const cached = [];
for (const asset of cold) cached.push(await request(asset.path, { headers: { "if-none-match": asset.etag || "" } }));

const market = await request("/api/live/market?symbol=SOL");
const position = await request("/api/local/position");
const relayAcceptance = await request("/api/relay", jsonOptions({ idempotencyKey: `measurement-${Date.now()}`, signedTransactionBase64: "AQID" }));
const localExecution = await request("/api/local/direct", jsonOptions({ side: "LONG", quantity: 0.01, priceLimit: 200 }));
const receiptRecovery = await request("/api/receipts");

const workflow = [market, position, relayAcceptance, localExecution, receiptRecovery];
const sum = (items, key) => items.reduce((total, item) => total + (Number(item[key]) || 0), 0);

console.log(JSON.stringify({
  measuredAt: new Date().toISOString(),
  baseUrl,
  accounting: "HTTP request/response bodies only; TCP/TLS headers are not included.",
  coldAssets: cold,
  cachedAssets: cached,
  workflow: {
    steps: workflow,
    requestBodyBytes: sum(workflow, "requestBodyBytes"),
    responseBodyBytes: sum(workflow, "responseBodyBytes"),
    totalBodyBytes: sum(workflow, "requestBodyBytes") + sum(workflow, "responseBodyBytes"),
  },
  caveats: [
    "The relay step is safe-default not-submitted acceptance of a test payload, not a mainnet transaction.",
    "The local execution step is authentic Phoenix LiteSVM execution with synthetic fixture collateral.",
    "Cold and cached refer to HTTP response behavior; browser cache behavior is not directly measured here.",
  ],
}, null, 2));
