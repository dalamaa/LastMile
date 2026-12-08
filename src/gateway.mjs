import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const BASE32 = /^[A-Z0-9-]{8,80}$/;
const NUMBER = "(?:0|[1-9]\\d*)(?:\\.\\d+)?";

function canonical(value) {
  return value.trim().replace(/\s+/g, " ").toUpperCase();
}

function fingerprint(value) {
  return createHash("sha256").update(value).digest("hex").slice(0, 24);
}

function expiryMs(raw) {
  const numeric = Number(raw);
  if (!Number.isSafeInteger(numeric)) throw new Error("EXP must be a unix timestamp");
  return numeric < 1_000_000_000_000 ? numeric * 1000 : numeric;
}

export function parseSmsCommand(raw, now = Date.now()) {
  if (typeof raw !== "string" || raw.length > 240) throw new Error("command must be a non-empty string under 240 bytes");
  const text = canonical(raw);
  const readMatch = text.match(/^(PRICE SOL|POS|STATUS)(?:\s+AUTH\s+([A-Z0-9-]{8,80}))?(?:\s+PIN\s+(\d{6}))?$/);
  if (readMatch) {
    const [, readKind, authorization, pin] = readMatch;
    return {
      kind: readKind === "PRICE SOL" ? "price" : readKind === "POS" ? "position" : "status",
      symbol: readKind === "PRICE SOL" || readKind === "POS" ? "SOL" : undefined,
      authorization,
      pin,
      canonical: text,
    };
  }

  const match = text.match(new RegExp(`^(LONG|SHORT|REDUCE|CLOSE)\\s+SOL(?:\\s+(${NUMBER})(%)?)?(?:\\s+AT\\s+(${NUMBER}))?\\s+AUTH\\s+([A-Z0-9-]{8,80})\\s+EXP\\s+(\\d{10,13})(?:\\s+PIN\\s+(\\d{6}))?$`));
  if (!match) {
    throw new Error("invalid grammar; use LONG|SHORT|REDUCE|CLOSE SOL [quantity] AT price AUTH token EXP unix PIN six-digits");
  }
  const [, action, quantityRaw, percent, priceRaw, authorization, expiryRaw, pin] = match;
  if (!BASE32.test(authorization)) throw new Error("invalid authorization token");
  const expiresAt = expiryMs(expiryRaw);
  if (expiresAt <= now) throw new Error("authorization is expired");
  if ((action === "LONG" || action === "SHORT" || action === "REDUCE") && !quantityRaw) {
    throw new Error(`${action} requires a quantity`);
  }
  if (percent) throw new Error("percentage sizing requires a position read and is not enabled in this MVP");
  if (!priceRaw) throw new Error("price protection is required with AT <price>");
  const quantity = quantityRaw ? Number(quantityRaw) : null;
  const priceLimit = Number(priceRaw);
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1000) throw new Error("quantity must be between 0 and 1000 SOL");
  if (!Number.isFinite(priceLimit) || priceLimit <= 0 || priceLimit > 1_000_000) throw new Error("price limit is out of range");
  return {
    kind: "trade",
    action,
    symbol: "SOL",
    quantity,
    priceLimit,
    authorization,
    pin,
    expiresAt,
    canonical: text,
    fingerprint: fingerprint(text),
  };
}

export class ExecutionGateway {
  constructor({ localEngine, liveApi, statePath = process.env.LASTMILE_STATE_PATH || join(process.cwd(), ".lastmile-state", "gateway.json"), smsCapability = process.env.LASTMILE_SMS_CAPABILITY || "DEMO-BOUND-01" }) {
    this.localEngine = localEngine;
    this.liveApi = liveApi;
    this.records = new Map();
    this.statePath = statePath;
    this.smsCapability = smsCapability;
    this.loaded = false;
  }

  async load() {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const parsed = JSON.parse(await readFile(this.statePath, "utf8"));
      for (const record of parsed.records || []) this.records.set(record.fingerprint, record);
    } catch {
      // A first run has no state file. Invalid state is not allowed to block read-only startup.
    }
  }

  async persist() {
    await mkdir(dirname(this.statePath), { recursive: true });
    await writeFile(this.statePath, `${JSON.stringify({ records: [...this.records.values()] }, null, 2)}\n`);
  }

  async handleSms(raw) {
    await this.load();
    const command = parseSmsCommand(raw);
    if (command.kind === "price") return { kind: "read", result: await this.liveApi.market("SOL") };
    if (command.kind === "position") return { kind: "read", result: { message: "Provide an authority to read a live mainnet position; local demo position is available below.", local: await this.localEngine.position() } };
    if (command.kind === "status") return { kind: "read", result: { records: [...this.records.values()].slice(-10) } };
    const expected = Buffer.from(this.smsCapability);
    const supplied = Buffer.from(command.authorization);
    if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) throw new Error("invalid SMS authorization capability");

    const existing = this.records.get(command.fingerprint);
    if (existing) return { ...existing, duplicate: true, message: "same authorized command already has a receipt" };

    const id = randomUUID();
    const record = {
      id,
      fingerprint: command.fingerprint,
      command: command.canonical,
      transport: "sms-interactive-demo",
      environment: "authentic-local-litesvm",
      status: "pending",
      submittedAt: new Date().toISOString(),
    };
    this.records.set(command.fingerprint, record);
    await this.persist();
    try {
      const execution = await this.localEngine.executeDelegated({
        side: command.action === "LONG" ? "LONG" : "SHORT",
        quantity: command.quantity ?? 0,
        priceLimit: command.priceLimit,
        reduceOnly: command.action === "REDUCE" || command.action === "CLOSE",
        close: command.action === "CLOSE",
      });
      record.status = "confirmed";
      record.receipt = execution;
      await this.persist();
      return record;
    } catch (error) {
      record.status = "failed-known";
      record.error = error instanceof Error ? error.message : String(error);
      await this.persist();
      return record;
    }
  }

  async list() {
    await this.load();
    return [...this.records.values()];
  }
}
