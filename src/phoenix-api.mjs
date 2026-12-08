const DEFAULT_API_URL = "https://perp-api.phoenix.trade";

async function getJson(baseUrl, path) {
  const response = await fetch(`${baseUrl}${path}`, { headers: { accept: "application/json" } });
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`Phoenix API returned non-JSON (${response.status})`);
  }
  if (!response.ok) throw new Error(`Phoenix API ${response.status}: ${body?.message || text}`);
  return body;
}

export class PhoenixLiveApi {
  constructor(baseUrl = process.env.PHOENIX_API_URL || DEFAULT_API_URL) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
  }

  async markets() {
    return {
      source: "phoenix-mainnet-rest",
      endpoint: `${this.baseUrl}/v1/view/exchange/markets`,
      data: await getJson(this.baseUrl, "/v1/view/exchange/markets"),
    };
  }

  async market(symbol = "SOL") {
    const [config, stats, orderbook] = await Promise.all([
      getJson(this.baseUrl, `/v1/view/exchange/market/${encodeURIComponent(symbol)}`),
      getJson(this.baseUrl, `/v1/market/${encodeURIComponent(symbol)}/stats/latest`),
      getJson(this.baseUrl, `/v1/view/orderbook/${encodeURIComponent(symbol)}`),
    ]);
    return {
      source: "phoenix-mainnet-rest",
      symbol,
      endpoints: [
        `${this.baseUrl}/v1/view/exchange/market/${symbol}`,
        `${this.baseUrl}/v1/market/${symbol}/stats/latest`,
        `${this.baseUrl}/v1/view/orderbook/${symbol}`,
      ],
      config,
      stats,
      orderbook,
    };
  }

  async position(authority) {
    if (!authority) throw new Error("authority is required for a live position read");
    return {
      source: "phoenix-mainnet-rest",
      authority,
      endpoint: `${this.baseUrl}/v1/trader/state/${authority}?traderPdaIndex=0`,
      data: await getJson(this.baseUrl, `/v1/trader/state/${encodeURIComponent(authority)}?traderPdaIndex=0`),
    };
  }
}
