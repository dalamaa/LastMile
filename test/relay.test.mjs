import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { SignedTransactionRelay } from "../src/relay.mjs";

async function relayFixture({ send, readStatus } = {}) {
  const directory = await mkdtemp(join(tmpdir(), "lastmile-relay-"));
  return new SignedTransactionRelay({ statePath: join(directory, "relay.json"), send, readStatus });
}

test("relay deduplicates identical signed bytes and rejects tampering", async () => {
  const relay = await relayFixture();
  const payload = { idempotencyKey: "tx-1", signedTransactionBase64: "AQID" };
  const first = await relay.submit(payload);
  const duplicate = await relay.submit(payload);
  assert.equal(first.status, "not-submitted");
  assert.equal(duplicate.duplicate, true);
  await assert.rejects(() => relay.submit({ ...payload, signedTransactionBase64: "BAUG" }), /different signed bytes/);
});

test("concurrent relay retries submit once", async () => {
  let sends = 0;
  const relay = await relayFixture({ send: async () => { sends += 1; await new Promise((resolve) => setTimeout(resolve, 20)); return "sig-test"; } });
  const payload = { idempotencyKey: "tx-2", signedTransactionBase64: "AQID" };
  const results = await Promise.all([relay.submit(payload, { enabled: true }), relay.submit(payload, { enabled: true })]);
  assert.equal(sends, 1);
  assert.equal(results.filter((result) => result.duplicate).length, 1);
});

test("unknown confirmation is not treated as failure", async () => {
  const relay = await relayFixture({ send: async () => "sig-unknown", readStatus: async () => null });
  await relay.submit({ idempotencyKey: "tx-3", signedTransactionBase64: "AQID" }, { enabled: true });
  const status = await relay.status("tx-3");
  assert.equal(status.status, "unknown");
});
