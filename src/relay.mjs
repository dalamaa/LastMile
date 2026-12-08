import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

function payloadHash(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function decodePayload(value) {
  const text = String(value || "").trim();
  if (!text || text.length > 200_000 || !/^[A-Za-z0-9+/=_-]+$/.test(text)) throw new Error("signedTransactionBase64 must be a bounded base64 payload");
  const bytes = Buffer.from(text.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  if (!bytes.length) throw new Error("signed transaction payload is empty");
  return bytes;
}

export class SignedTransactionRelay {
  constructor({ statePath, send, readStatus }) {
    this.statePath = statePath;
    this.send = send;
    this.readStatus = readStatus;
    this.records = new Map();
    this.inFlight = new Map();
    this.loaded = false;
  }

  async load() {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const parsed = JSON.parse(await readFile(this.statePath, "utf8"));
      for (const record of parsed.records || []) this.records.set(record.idempotencyKey, record);
    } catch {
      // First run has no relay state.
    }
  }

  async persist() {
    await mkdir(dirname(this.statePath), { recursive: true });
    await writeFile(this.statePath, `${JSON.stringify({ records: [...this.records.values()] }, null, 2)}\n`);
  }

  async submit({ idempotencyKey, signedTransactionBase64, requestId = null }, { enabled = false } = {}) {
    await this.load();
    const key = String(idempotencyKey || "").trim();
    if (!key || key.length > 120) throw new Error("idempotencyKey is required");
    const bytes = decodePayload(signedTransactionBase64);
    const hash = payloadHash(bytes);
    const previous = this.records.get(key);
    if (previous) {
      if (previous.signedPayloadSha256 !== hash) throw new Error("idempotency key was reused with different signed bytes");
      return { ...previous, duplicate: true };
    }
    const concurrent = this.inFlight.get(key);
    if (concurrent) return { ...(await concurrent), duplicate: true };
    const operation = (async () => {
      if (!enabled) {
        const record = {
          idempotencyKey: key,
          status: "not-submitted",
          relay: "untrusted-courier-contract",
          signedBytesReceived: bytes.length,
          signedPayloadSha256: hash,
          reason: "mainnet submission is disabled by default; no private key is held by this service",
        };
        this.records.set(key, record);
        await this.persist();
        return record;
      }
      if (!this.send) throw new Error("relay submission function is not configured");
      const submission = await this.send(signedTransactionBase64, { idempotencyKey: key, requestId });
      const signature = typeof submission === "string" ? submission : submission?.localSignatureBase64 || submission?.signature || null;
      const record = { idempotencyKey: key, requestId, status: "submitted", signature, submission: typeof submission === "object" ? submission : undefined, submittedAt: new Date().toISOString(), signedBytesReceived: bytes.length, signedPayloadSha256: hash };
      this.records.set(key, record);
      await this.persist();
      return record;
    })();
    this.inFlight.set(key, operation);
    try {
      return await operation;
    } finally {
      this.inFlight.delete(key);
    }
  }

  async status(idempotencyKey) {
    await this.load();
    const record = this.records.get(idempotencyKey);
    if (!record) return { status: "not-found" };
    if (!record.signature || !this.readStatus) return record;
    const rpc = await this.readStatus(record.signature);
    if (!rpc) return { ...record, status: "unknown", note: "RPC has no definitive status; do not rebuild without renewed authorization" };
    if (rpc.err) return { ...record, status: "failed-known", rpc };
    if (rpc.confirmationStatus === "finalized") return { ...record, status: "finalized", rpc };
    return { ...record, status: "submitted", rpc };
  }

  async list() {
    await this.load();
    return [...this.records.values()];
  }
}
