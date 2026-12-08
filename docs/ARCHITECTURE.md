# LastMile architecture

LastMile is a transport-independent execution gateway for manually authorized Solana perpetual actions.

```text
Lite UI ─┐
        ├─ strict gateway validation ─ demo fixture signer OR signed transaction courier ─ Phoenix
SMS adapter ┘                                      │
                                                   └─ receipt + position readback
```

## Environments

- **Live mainnet reads:** the server proxies verified Phoenix REST routes for market data and a trader-state snapshot. Reads do not mutate state.
- **Authentic local execution:** `@ellipsis-labs/rise@0.14.1` plus `@ellipsis-labs/rise/litesvm` and `litesvm@1.6.3` execute the deployed Phoenix Eternal, Ember, Flight and Hawkeye binaries in LiteSVM. Fixture collateral is synthetic and local-only.
- **Mainnet relay contract:** `POST /api/relay` accepts a complete signed transaction and never signs it. Submission is disabled unless `ENABLE_MAINNET_SUBMIT=1` is explicitly set; the default demo cannot spend funds.
- **Client-signing status:** the browser proof uses synthetic fixture actor `taker1`. The server prepares an unsigned Phoenix v0 message; the browser signs it with WebCrypto Ed25519, constructs the complete wire transaction, and sends only signed bytes to `/api/local/relay`. `/api/local/direct` remains a separately labeled server-side `taker0` comparison path. No production wallet key is used.

## Authorization boundaries

The local SMS demonstration creates a Phoenix permission account for a synthetic owner and a fresh delegate key, sets `POSITION_AUTHORITY_PERMISSION` with `allowedSignerActions: 1`, then submits a delegated market-order instruction. The second identical submission is expected to fail because the permission is consumed. The harness also experimentally rejects an order after the permission expiry and after a `permission: 0n` revoke.

Phoenix permissions currently bind capability and usage, not the exact SMS market, side, size or price. The gateway therefore requires an expiry, authorization token and price protection in its grammar, but those application fields are not by themselves Phoenix-native authorization.

The relay does not accept phone number identity as authentication. In production, the SMS adapter must authenticate a capability or a complete signed transaction before submission. Owner keys remain on the user's signing device. The current demo capability is a shared bearer token, so it is not equivalent to a cryptographic SMS intent.

## Failure handling

- Identical signed transactions may be retried while their blockhash remains valid.
- A duplicate gateway command returns the existing receipt rather than rebuilding.
- A relay RPC result that has no definitive status is exposed as `unknown`, never `failed`.
- Gateway and relay state are persisted, but the synthetic LiteSVM position itself is process-local and is recreated on restart.
- The demo has one fixture actor; production user isolation, per-user state paths and wallet/session binding are still required.
- An expired transaction is not rebuilt automatically; the user must authorize a new transaction after resolving the prior status.
- Durable nonce is intentionally not in this MVP because it adds a separate nonce-account lifecycle and does not improve the core proof.
