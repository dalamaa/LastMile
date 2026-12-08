import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ExecutionGateway, parseSmsCommand } from "../src/gateway.mjs";

test("parses a bounded, price-protected trade command", () => {
  const command = parseSmsCommand("  long   sol 1.25 at 200 auth demo-bound-01 exp 4102444800 pin 123456  ", 1_700_000_000_000);
  assert.equal(command.action, "LONG");
  assert.equal(command.quantity, 1.25);
  assert.equal(command.priceLimit, 200);
  assert.equal(command.expiresAt, 4102444800000);
  assert.equal(command.pin, "123456");
  assert.equal(parseSmsCommand("POS AUTH DEMO-BOUND-01 PIN 123456").authorization, "DEMO-BOUND-01");
});

test("rejects an expired command and an unbounded command", () => {
  assert.throws(() => parseSmsCommand("LONG SOL 1 AT 200 AUTH DEMO-BOUND-01 EXP 1700000000", 1_700_000_001_000), /expired/);
  assert.throws(() => parseSmsCommand("LONG SOL AUTH DEMO-BOUND-01 EXP 4102444800", 1_700_000_000_000), /requires a quantity|invalid grammar/);
});

test("rejects an invalid SMS capability", async () => {
  const gateway = new ExecutionGateway({
    smsCapability: "REAL-CAPABILITY",
    localEngine: { executeDelegated: async () => ({ executionId: "should-not-run" }), position: async () => ({}) },
    liveApi: { market: async () => ({}) },
    statePath: join(await mkdtemp(join(tmpdir(), "lastmile-gateway-")), "gateway.json"),
  });
  await assert.rejects(() => gateway.handleSms("LONG SOL 1 AT 200 AUTH DEMO-BOUND-01 EXP 4102444800"), /invalid SMS authorization capability/);
});

test("same authorized command is idempotent", async () => {
  let executions = 0;
  const directory = await mkdtemp(join(tmpdir(), "lastmile-gateway-"));
  const gateway = new ExecutionGateway({
    localEngine: { executeDelegated: async () => { executions += 1; return { executionId: "local-test" }; }, position: async () => ({ baseLots: "0" }) },
    liveApi: { market: async () => ({}) },
    statePath: join(directory, "gateway.json"),
  });
  const raw = "LONG SOL 1 AT 200 AUTH DEMO-BOUND-01 EXP 4102444800";
  const first = await gateway.handleSms(raw);
  const second = await gateway.handleSms(raw);
  assert.equal(first.status, "confirmed");
  assert.equal(second.duplicate, true);
  assert.equal(executions, 1);
});

test("receipt state survives a gateway restart", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lastmile-gateway-"));
  const statePath = join(directory, "gateway.json");
  const dependency = { localEngine: { executeDelegated: async () => ({ executionId: "local-persisted" }), position: async () => ({ baseLots: "0" }) }, liveApi: { market: async () => ({}) } };
  const firstGateway = new ExecutionGateway({ ...dependency, smsCapability: "DEMO-BOUND-02", statePath });
  await firstGateway.handleSms("LONG SOL 1 AT 200 AUTH DEMO-BOUND-02 EXP 4102444800");
  const restartedGateway = new ExecutionGateway({ ...dependency, smsCapability: "DEMO-BOUND-02", statePath });
  const receipts = await restartedGateway.list();
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].status, "confirmed");
});

test("concurrent duplicate commands execute once", async () => {
  let executions = 0;
  const directory = await mkdtemp(join(tmpdir(), "lastmile-gateway-"));
  const gateway = new ExecutionGateway({
    smsCapability: "DEMO-BOUND-03",
    localEngine: { executeDelegated: async () => { executions += 1; await new Promise((resolve) => setTimeout(resolve, 20)); return { executionId: "local-concurrent" }; }, position: async () => ({}) },
    liveApi: { market: async () => ({}) },
    statePath: join(directory, "gateway.json"),
  });
  const results = await Promise.all([
    gateway.handleSms("LONG SOL 1 AT 200 AUTH DEMO-BOUND-03 EXP 4102444800"),
    gateway.handleSms("LONG SOL 1 AT 200 AUTH DEMO-BOUND-03 EXP 4102444800"),
  ]);
  assert.equal(executions, 1);
  assert.equal(results.filter((result) => result.duplicate).length, 1);
});
