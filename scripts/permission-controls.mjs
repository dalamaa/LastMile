import { address } from "@solana/kit";
import {
  Side,
  POSITION_AUTHORITY_PERMISSION,
  buildCreatePermissionIx,
  buildSetPermissionIx,
  buildPlaceMarketOrderDelegatedIx,
  getPhoenixPermissionAddress,
  getPlaceMarketOrderDecoder,
} from "@ellipsis-labs/rise";
import { PhoenixLocalEngine } from "../src/phoenix-local.mjs";

const engine = new PhoenixLocalEngine();
await engine.initialize();
const context = engine.context;
const actor = engine.actor;
const owner = address(actor.pubkey);
const programAddress = address(context.fixture.programs.phoenixEternal);
const common = {
  programAddress,
  logAuthorityAddress: address(context.fixture.addresses.logAuthority),
};

async function prepareCase(label, { expiresAtTimestamp, revoke }) {
  const delegateSeed = `permission-control-${label}`;
  const delegate = await context.addSigner(delegateSeed, 1_000_000_000n);
  const permissionPda = await getPhoenixPermissionAddress(owner, delegate, programAddress);
  const create = buildCreatePermissionIx({ payer: owner, permissionAuthority: owner, delegatedKey: delegate, permissionPda, ...common });
  const grant = buildSetPermissionIx({
    permissionAuthority: owner,
    delegatedKey: delegate,
    permissionPda,
    permission: POSITION_AUTHORITY_PERMISSION,
    expiresAtTimestamp,
    allowedSignerActions: 1n,
    ...common,
  });
  await context.trySend([create, grant], actor);
  if (revoke) {
    await context.trySend([buildSetPermissionIx({
      permissionAuthority: owner,
      delegatedKey: delegate,
      permissionPda,
      permission: 0n,
      expiresAtTimestamp: null,
      allowedSignerActions: null,
      ...common,
    })], actor);
  }
  if (expiresAtTimestamp !== null && !revoke) {
    const clock = context.vm.getClock();
    clock.unixTimestamp = expiresAtTimestamp + 1n;
    context.vm.setClock(clock);
  }

  const ordinary = await context.marketOrderWith(actor, "SOL", Side.Bid, { kind: "baseUnits", value: 1 }, 200);
  const orderPacket = getPlaceMarketOrderDecoder().decode(ordinary.data);
  const market = context.fixture.markets.find((item) => item.symbol === "SOL");
  const delegated = buildPlaceMarketOrderDelegatedIx({
    ...common,
    globalConfigurationAddress: address(context.fixture.addresses.globalConfig),
    traderWallet: delegate,
    permissionAccount: permissionPda,
    traderAccount: address(actor.traderAccount),
    perpAssetMap: address(context.fixture.addresses.perpAssetMap),
    globalTraderIndex: context.fixture.addresses.globalTraderIndex.map(address),
    activeTraderBuffer: context.fixture.addresses.activeTraderBuffer.map(address),
    orderbook: address(market.orderbook),
    splineCollection: address(market.spline),
    orderPacket,
  });
  try {
    await context.trySendAs([delegated], delegateSeed);
    return { accepted: true, error: null, permissionPda: permissionPda.toString() };
  } catch (error) {
    return { accepted: false, error: error instanceof Error ? error.message : String(error), permissionPda: permissionPda.toString() };
  }
}

console.log(JSON.stringify({
  sdk: "@ellipsis-labs/rise 0.14.1",
  harness: "@ellipsis-labs/rise/litesvm + litesvm 1.6.3",
  expiredPermission: await prepareCase("expired", { expiresAtTimestamp: 1n, revoke: false }),
  revokedPermission: await prepareCase("revoked", { expiresAtTimestamp: null, revoke: true }),
}, null, 2));
