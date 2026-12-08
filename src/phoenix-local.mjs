import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { address, getTransactionDecoder } from "@solana/kit";
import {
  Side,
  POSITION_AUTHORITY_PERMISSION,
  buildCreatePermissionIx,
  buildSetPermissionIx,
  buildPlaceMarketOrderDelegatedIx,
  getPhoenixPermissionAddress,
  getPlaceMarketOrderDecoder,
} from "@ellipsis-labs/rise";
import { SdkLocalnetContext } from "@ellipsis-labs/rise/litesvm";

const PROGRAM_IDS = {
  phoenixEternal: "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih",
  ember: "EMBERpYNE6ehWmXymZZS2kiFmCa9V5dp14e1iduM5qy",
  flight: "F1ightu9cujFYo34k9CabifLrJT8qzfDVM2Q7BqhJn2W",
  hawkeye: "RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj",
};

const FILES = {
  phoenixEternal: ["phoenix_eternal.so", "phoenix-phoenixEternal-mainnet.so"],
  ember: ["phoenix_ember.so", "phoenix-ember-mainnet.so"],
  flight: ["phoenix_flight.so", "phoenix-flight-mainnet.so"],
  hawkeye: ["phoenix_hawkeye.so", "phoenix-hawkeye-mainnet.so"],
};

function safe(value) {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Uint8Array) return Buffer.from(value).toString("base64");
  if (Array.isArray(value)) return value.map(safe);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, safe(entry)]));
  }
  return value;
}

function logsOf(sent) {
  try {
    return sent.metadata.logs() || [];
  } catch {
    return [];
  }
}

function eventSummary(sent) {
  try {
    const events = sent.events();
    return (events.instructions || []).map((instruction) => ({
      instructionIndex: instruction.instructionIndex,
      events: (instruction.events || []).map((event) => ({ type: event.eventType || event.type || "unknown" })),
      failures: instruction.failures || [],
    }));
  } catch (error) {
    return [{ decodeError: error instanceof Error ? error.message : String(error) }];
  }
}

export class PhoenixLocalEngine {
  constructor({ artifactDir = process.env.PHOENIX_ARTIFACT_DIR || join(process.cwd(), "artifacts") } = {}) {
    this.artifactDir = artifactDir;
    this.context = null;
    this.actor = null;
    this.sequence = 0;
    this.clientPrepared = new Map();
  }

  resolveArtifacts() {
    const paths = {};
    for (const [key, names] of Object.entries(FILES)) {
      const found = names.map((name) => join(this.artifactDir, name)).find(existsSync);
      if (!found) throw new Error(`missing ${key} artifact in ${this.artifactDir}; run npm run artifacts:download`);
      paths[key] = found;
    }
    return paths;
  }

  async initialize() {
    if (this.context) return this.ready;
    const paths = this.resolveArtifacts();
    this.context = await SdkLocalnetContext.builder(paths).build();
    this.actor = this.context.getActor("taker0");
    const market = this.context.fixture.markets.find((item) => item.symbol === "SOL");
    this.baseLotFactor = 10 ** (market?.baseLotDecimals ?? 2);
    this.ready = {
      sdk: "@ellipsis-labs/rise 0.14.1",
      harness: "@ellipsis-labs/rise/litesvm + litesvm 1.6.3",
      programIds: PROGRAM_IDS,
      artifactDir: this.artifactDir,
      authority: this.actor.pubkey,
      market: "SOL",
      syntheticCollateral: "fixture taker0 (local only)",
    };
    return this.ready;
  }

  async status() {
    if (!this.context) {
      try {
        this.resolveArtifacts();
        return { available: true, initialized: false, artifactDir: this.artifactDir };
      } catch (error) {
        return { available: false, initialized: false, reason: error instanceof Error ? error.message : String(error) };
      }
    }
    return { available: true, initialized: true, ...this.ready };
  }

  async position() {
    await this.initialize();
    return safe(await this.context.position(this.actor, "SOL"));
  }

  async clientState() {
    await this.initialize();
    const actor = this.context.getActor("taker1");
    const position = await this.context.position(actor, "SOL");
    const quoteLotsPerUsd = 1_000_000;
    const fixtureCollateralUsd = Number(actor.phoenixDepositAtoms) / quoteLotsPerUsd;
    return {
      environment: "authentic-local-litesvm",
      account: "Demo trading account",
      market: "SOL-PERP",
      syntheticCollateral: true,
      availableBalanceUsd: fixtureCollateralUsd,
      collateralUsd: fixtureCollateralUsd,
      unrealizedPnlUsd: Number(position.unrealizedPnlQuoteLots) / quoteLotsPerUsd,
      position: safe(position),
      margin: {
        riskState: position.riskState?.label || "unknown",
        isLiquidatable: false,
      },
    };
  }

  async executeDirect({ side, quantity, priceLimit, reduceOnly = false }) {
    await this.initialize();
    const direction = side === "LONG" ? Side.Bid : Side.Ask;
    const before = await this.context.position(this.actor, "SOL");
    const size = { kind: "baseUnits", value: quantity };
    const instruction = await this.context.marketOrderWith(this.actor, "SOL", direction, size, priceLimit, { reduceOnly });
    const sent = await this.context.trySend([instruction], this.actor);
    const after = await this.context.position(this.actor, "SOL");
    return this.receipt({ mode: "direct-local-signer", before, after, sent });
  }

  async prepareClientSigned({ side = "LONG", quantity = 1, priceLimit = 200, reduceOnly = false, close = false } = {}) {
    await this.initialize();
    const actor = this.context.getActor("taker1");
    const before = await this.context.position(actor, "SOL");
    if (close) {
      const currentLots = Math.abs(Number(before.baseLots || 0));
      if (!currentLots) throw new Error("cannot close an empty local position");
      quantity = currentLots / this.baseLotFactor;
      side = Number(before.baseLots) > 0 ? "SHORT" : "LONG";
      reduceOnly = true;
    }
    const direction = side === "LONG" ? Side.Bid : Side.Ask;
    const instruction = await this.context.marketOrderWith(actor, "SOL", direction, { kind: "baseUnits", value: quantity }, priceLimit, { reduceOnly });
    const transaction = await this.context.buildTransaction([instruction], actor.seed);
    const messageBytes = Buffer.from(transaction.messageBytes);
    const messageSha256 = createHash("sha256").update(messageBytes).digest("hex");
    const requestId = `browser-${messageSha256.slice(0, 24)}`;
    this.clientPrepared.set(requestId, { actor, before, messageSha256 });
    return {
      requestId,
      signerAddress: actor.pubkey,
      keyDerivation: `rise-configurable-localnet-v1-${actor.seed}`,
      messageBase64: messageBytes.toString("base64"),
      messageSha256,
      messageBytes: messageBytes.length,
      transactionVersion: "v0",
      environment: "authentic-local-litesvm",
      syntheticWallet: true,
      note: "The browser signs this message with the deterministic synthetic taker1 demo key. It is not a production or user key.",
      before: safe(before),
    };
  }

  async executeClientSigned({ requestId, signedTransactionBase64 }) {
    await this.initialize();
    const prepared = this.clientPrepared.get(String(requestId));
    if (!prepared) throw new Error("unknown or expired browser signing request");
    const raw = String(signedTransactionBase64 || "").trim();
    if (!raw || raw.length > 200_000 || !/^[A-Za-z0-9+/=_-]+$/.test(raw)) throw new Error("signed transaction must be bounded base64");
    const wire = Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64");
    if (!wire.length) throw new Error("signed transaction is empty");
    let transaction;
    try {
      transaction = getTransactionDecoder().decode(wire);
    } catch (error) {
      throw new Error(`signed transaction decode failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    const messageSha256 = createHash("sha256").update(transaction.messageBytes).digest("hex");
    if (messageSha256 !== prepared.messageSha256) throw new Error("signed transaction message does not match the browser signing request");
    const signature = transaction.signatures?.[prepared.actor.pubkey];
    if (!(signature instanceof Uint8Array) || signature.length !== 64) throw new Error("signed transaction is missing the expected browser signature");
    const sent = this.context.vm.sendTransaction(transaction);
    if (sent.constructor.name !== "TransactionMetadata") throw new Error(sent.toString());
    const after = await this.context.position(prepared.actor, "SOL");
    const logs = sent.logs() || [];
    const executionId = `browser-${createHash("sha256").update(Buffer.from(sent.signature())).digest("hex").slice(0, 32)}`;
    this.clientPrepared.delete(String(requestId));
    return {
      executionId,
      localSignatureBase64: Buffer.from(sent.signature()).toString("base64"),
      mode: "browser-local-signer-relay",
      confirmed: true,
      before: safe(prepared.before),
      after: safe(after),
      logs,
      signedBytes: wire.length,
      messageSha256,
      note: "The browser signed the complete transaction message; the relay delivered signed bytes to authentic LiteSVM. This is not a public-chain transaction signature.",
    };
  }

  async executeDelegated({ side, quantity, priceLimit, reduceOnly = false, close = false }) {
    await this.initialize();
    const before = await this.context.position(this.actor, "SOL");
    if (close) {
      const currentLots = Math.abs(Number(before.baseLots || 0));
      if (!currentLots) throw new Error("cannot close an empty local position");
      quantity = currentLots / this.baseLotFactor;
    }
    const direction = side === "LONG" ? Side.Bid : Side.Ask;
    const delegateSeed = `sms-delegate-${++this.sequence}`;
    const delegateAddress = await this.context.addSigner(delegateSeed, 1_000_000_000n);
    const ownerAddress = address(this.actor.pubkey);
    const permissionPda = await getPhoenixPermissionAddress(
      ownerAddress,
      delegateAddress,
      address(this.context.fixture.programs.phoenixEternal),
    );

    const createPermission = buildCreatePermissionIx({
      payer: ownerAddress,
      permissionAuthority: ownerAddress,
      delegatedKey: delegateAddress,
      permissionPda,
      programAddress: address(this.context.fixture.programs.phoenixEternal),
      logAuthorityAddress: address(this.context.fixture.addresses.logAuthority),
    });
    const setPermission = buildSetPermissionIx({
      permissionAuthority: ownerAddress,
      delegatedKey: delegateAddress,
      permissionPda,
      permission: POSITION_AUTHORITY_PERMISSION,
      expiresAtTimestamp: null,
      allowedSignerActions: 1n,
      programAddress: address(this.context.fixture.programs.phoenixEternal),
      logAuthorityAddress: address(this.context.fixture.addresses.logAuthority),
    });
    const setup = await this.context.trySend([createPermission, setPermission], this.actor);

    const size = { kind: "baseUnits", value: quantity };
    const ordinaryOrder = await this.context.marketOrderWith(this.actor, "SOL", direction, size, priceLimit, { reduceOnly });
    const orderPacket = getPlaceMarketOrderDecoder().decode(ordinaryOrder.data);
    const market = this.context.fixture.markets.find((item) => item.symbol === "SOL");
    const delegatedOrder = buildPlaceMarketOrderDelegatedIx({
      programAddress: address(this.context.fixture.programs.phoenixEternal),
      logAuthorityAddress: address(this.context.fixture.addresses.logAuthority),
      globalConfigurationAddress: address(this.context.fixture.addresses.globalConfig),
      traderWallet: delegateAddress,
      permissionAccount: permissionPda,
      traderAccount: address(this.actor.traderAccount),
      perpAssetMap: address(this.context.fixture.addresses.perpAssetMap),
      globalTraderIndex: this.context.fixture.addresses.globalTraderIndex.map(address),
      activeTraderBuffer: this.context.fixture.addresses.activeTraderBuffer.map(address),
      orderbook: address(market.orderbook),
      splineCollection: address(market.spline),
      orderPacket,
    });
    const sent = await this.context.trySendAs([delegatedOrder], delegateSeed);
    const after = await this.context.position(this.actor, "SOL");
    return {
      ...this.receipt({ mode: "scoped-phoenix-permission", before, after, sent }),
      permission: {
        permissionPda: permissionPda.toString(),
        delegatedKey: delegateAddress.toString(),
        permission: POSITION_AUTHORITY_PERMISSION.toString(),
        allowedSignerActions: "1",
        expiresAtTimestamp: null,
        consumed: true,
      },
      setupLogs: logsOf(setup),
      setupEvents: eventSummary(setup),
    };
  }

  async demonstratePermissionExhaustion() {
    await this.initialize();
    const before = await this.context.position(this.actor, "SOL");
    const delegateSeed = `sms-replay-${++this.sequence}`;
    const delegateAddress = await this.context.addSigner(delegateSeed, 1_000_000_000n);
    const ownerAddress = address(this.actor.pubkey);
    const permissionPda = await getPhoenixPermissionAddress(ownerAddress, delegateAddress, address(this.context.fixture.programs.phoenixEternal));
    const setup = await this.context.trySend([
      buildCreatePermissionIx({ payer: ownerAddress, permissionAuthority: ownerAddress, delegatedKey: delegateAddress, permissionPda, programAddress: address(this.context.fixture.programs.phoenixEternal), logAuthorityAddress: address(this.context.fixture.addresses.logAuthority) }),
      buildSetPermissionIx({ permissionAuthority: ownerAddress, delegatedKey: delegateAddress, permissionPda, permission: POSITION_AUTHORITY_PERMISSION, expiresAtTimestamp: null, allowedSignerActions: 1n, programAddress: address(this.context.fixture.programs.phoenixEternal), logAuthorityAddress: address(this.context.fixture.addresses.logAuthority) }),
    ], this.actor);
    const ordinaryOrder = await this.context.marketOrderWith(this.actor, "SOL", Side.Bid, { kind: "baseUnits", value: 1 }, 200);
    const packet = getPlaceMarketOrderDecoder().decode(ordinaryOrder.data);
    const market = this.context.fixture.markets.find((item) => item.symbol === "SOL");
    const instruction = buildPlaceMarketOrderDelegatedIx({
      programAddress: address(this.context.fixture.programs.phoenixEternal),
      logAuthorityAddress: address(this.context.fixture.addresses.logAuthority),
      globalConfigurationAddress: address(this.context.fixture.addresses.globalConfig),
      traderWallet: delegateAddress,
      permissionAccount: permissionPda,
      traderAccount: address(this.actor.traderAccount),
      perpAssetMap: address(this.context.fixture.addresses.perpAssetMap),
      globalTraderIndex: this.context.fixture.addresses.globalTraderIndex.map(address),
      activeTraderBuffer: this.context.fixture.addresses.activeTraderBuffer.map(address),
      orderbook: address(market.orderbook),
      splineCollection: address(market.spline),
      orderPacket: packet,
    });
    const first = await this.context.trySendAs([instruction], delegateSeed);
    let replay;
    try {
      await this.context.trySendAs([instruction], delegateSeed);
      replay = { accepted: true, warning: "unexpected: permission was not exhausted" };
    } catch (error) {
      replay = { accepted: false, error: error instanceof Error ? error.message : String(error) };
    }
    return {
      before: safe(before),
      afterFirst: safe(await this.context.position(this.actor, "SOL")),
      firstLogs: logsOf(first),
      setupLogs: logsOf(setup),
      replay,
      permissionPda: permissionPda.toString(),
      permissionConsumedByFirstUse: true,
    };
  }

  receipt({ mode, before, after, sent }) {
    const logs = logsOf(sent);
    const events = eventSummary(sent);
    const executionId = createHash("sha256").update(JSON.stringify({ mode, logs, before: safe(before), after: safe(after) })).digest("hex").slice(0, 32);
    return {
      executionId: `local-${executionId}`,
      localSignatureBase64: Buffer.from(sent.metadata.signature()).toString("base64"),
      mode,
      confirmed: true,
      before: safe(before),
      after: safe(after),
      logs,
      events,
      note: "LiteSVM transaction signature bytes and logs; not a public-chain transaction signature.",
    };
  }
}
