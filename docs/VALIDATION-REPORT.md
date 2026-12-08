# LastMile validation evidence

Validation run: 2026-12-08, local workspace and isolated VPS deployment, Node 20.15.0. No paid service or mainnet submission was used.

## Provenance and execution

- SDK: `@ellipsis-labs/rise@0.14.1`
- Harness: `@ellipsis-labs/rise/litesvm` with `litesvm@1.6.3`
- Artifact command: `npm run artifacts:download`
- Artifact source: Solana mainnet public RPC; the downloaded manifest records program-data slots and SHA-256 hashes.
- Programs loaded into LiteSVM: Eternal `EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih`, Ember `EMBERpYNE6ehWmXymZZS2kiFmCa9V5dp14e1iduM5qy`, Flight `F1ightu9cujFYo34k9CabifLrJT8qzfDVM2Q7BqhJn2W`, Hawkeye `RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj`.
- Test command: `npm test` — 9/9 tests passed.

The direct local lifecycle produced base-lot state transitions `0 → 100 → 60 → 0` for open, reduce and close. Logs included `Phoenix Eternal: Place Market Order`, `Successfully added position to selected trader`, and Phoenix events including `SplineFilled`, `TradeSummary`, `PricesUpdated` and `MarketSummary`. These are authentic local program executions with synthetic fixture collateral; they are not public-chain trades.

The running gateway also executed a delegated order through the SMS path. Its recorded state was `baseLots 2 → 102`, with local signature bytes:

```text
D3HIaETm0vPMW0syfvH7tkR/ts7/5xyFfhn3yIUqR3FfvFzjGch9mlvuzqMG0fBRic2juXnQFEZLFvYv02YFAA==
```

The response explicitly labels this a LiteSVM signature, not a Solana public-chain signature.

## Permission enforcement

Command: `node scripts/permission-controls.mjs`.

- `POSITION_AUTHORITY_PERMISSION` with `allowedSignerActions: 1` was consumed on the first delegated order; replay failed with `IncorrectAuthority`.
- An order after advancing the LiteSVM clock beyond `expiresAtTimestamp: 1` failed with `IncorrectAuthority`.
- An order after an explicit `permission: 0n` revoke failed with `IncorrectAuthority`.
- Phoenix's permission account does not encode the SMS market, side, quantity or price. Those fields are constrained by the gateway parser and are not cryptographically bound by the permission account.

## Client signing and relay

The browser proof now signs a complete Phoenix v0 transaction locally with WebCrypto Ed25519 using synthetic fixture actor `taker1`. The server returns the unsigned message; the browser constructs the 502-byte wire transaction and sends only signed bytes to `/api/local/relay`. Authentic LiteSVM changed position state from `baseLots 0` to `100` in the final public CDP run. The separate `/api/local/direct` button remains a clearly labeled server-side `taker0` comparison path.

The separate relay accepts complete signed transaction bytes, hashes them, persists an idempotency record and never signs. With default settings it returned `not-submitted`. Repeating the same key and bytes returned `duplicate: true`; reusing the key with altered bytes returned HTTP 400, `idempotency key was reused with different signed bytes`. A missing RPC status is returned as `unknown`, not as failure. Mainnet submission is disabled unless `ENABLE_MAINNET_SUBMIT=1` is explicitly set.

The final public HTTPS interruption run cut the browser connection before the relay response. Receipt lookup recovered `status: submitted`, execution ID `browser-89d92ba74a50f054f2cb14aca74b6b8b`, and authentic local state `0 → 100` base lots. Retrying the exact signed request returned `duplicate: true`.

## Public deployment

`https://lastmile.penipex.com` resolves to the OVH VPS at `158.69.216.89`. Nginx proxies only this hostname to the LastMile container on `127.0.0.1:5127`; the existing service on `127.0.0.1:8787` was not touched. Let’s Encrypt issued a certificate valid through 2027-03-08 and Nginx redirects HTTP to HTTPS. The container uses a read-only root, dropped capabilities, non-root Node user, explicit resource limits, a visitor-state tmpfs, visitor cookies with independent capabilities, a reset endpoint, and `ENABLE_MAINNET_SUBMIT=0`.

Two independent HTTPS sessions returned different visitor IDs and capabilities. The public health response reports `visitorIsolation: true` and `180 requests per 60s per source`.

## Network measurements

Measured with `node scripts/measure-network.mjs` against the isolated gateway at `http://127.0.0.1:8787`. Values are HTTP body bytes only, excluding TCP/TLS headers.

| Operation | Response body | Result |
|---|---:|---|
| Cold `/` | 13,836 B | HTTP 200 |
| Cold `/styles.css` | 17,950 B | HTTP 200 |
| Cold `/app.js` | 7,068 B | HTTP 200 |
| Cold UI total | 38,854 B | — |
| Cached UI revalidation | 0 B each | HTTP 304 via ETag |
| Mainnet market read | 6,372 B | HTTP 200; Phoenix REST fan-out behind gateway |
| Local position read | 697 B | HTTP 200 |
| Relay acceptance | 314 B response / 79 B request | safe default, not submitted |
| Local Phoenix execution | 2,930 B response / 48 B request | confirmed LiteSVM |
| Receipt recovery | 655 B | HTTP 200 |
| Complete measured workflow | 11,095 B total body | 127 B request + 10,968 B response |

The final public browser-level measurements are in [BROWSER-VALIDATION.md](BROWSER-VALIDATION.md). They use Chrome CDP at true 128/64/16 Kbps and 1,200 ms latency, and include body and encoded transfer counts. The prior curl measurements should not be used as link-speed evidence. No equivalent authenticated official Phoenix UI workflow was available, so no superiority claim is made.

## SMS status

`POST /api/sms/webhook` was tested locally. Missing secret returned HTTP 401. The configured shared secret plus valid demo capability returned HTTP 200 and the delegated Phoenix LiteSVM execution above. Separately, a real carrier SMS was received by Twilio during the demonstration: the correctly authenticated command passed signature, sender and PIN checks and produced the local position change; a second carrier message with an incorrect PIN was rejected and left the position unchanged. No phone number, PIN or provider credential is included in this repository.

The Twilio carrier adapter and its configuration are documented in [SMS-GATEWAY.md](SMS-GATEWAY.md). Twilio's signed form webhook is verified before MessageSid-based idempotent processing. Carrier delivery was verified in the real demonstration; public trade execution remains authentic local Phoenix LiteSVM with synthetic collateral and mainnet submission disabled.

## Security and resilience coverage

`npm test` covers malformed/unbounded input, expired input, invalid capability, duplicate and concurrent gateway commands, persisted gateway receipts, duplicate relay submission, altered signed bytes, concurrent relay retries and unknown confirmation. The local Phoenix script covers exhausted, expired and revoked delegated permissions.

Not complete: external wallet integration, provider-specific HMAC verification, physical SMS delivery, packet-loss shaping, durable nonce, public mainnet execution and persistent local position state across process restart. The gateway's synthetic LiteSVM position is recreated on restart even though receipt JSON persists. Public demo isolation is in-memory with a 60-minute TTL and 64-session cap; it is not an account system.

## Recommendation

**CONDITIONAL GO for a truthful hackathon demo.** The zero-cost authentic Phoenix execution, genuine synthetic browser signing, public HTTPS evidence, relay/idempotency recovery and delegated permission tests are strong enough to submit if the submission clearly labels local LiteSVM, synthetic collateral and simulated SMS carrier delivery. **NO-GO for claiming production mainnet trading or cryptographically signed SMS intents.**

Remaining time estimate:

- 30–60 minutes for final demo rehearsal, screenshots/video and submission copy.
- 2–4 hours for a real wallet-signing/mainnet relay integration, excluding collateral and operational review.
- 2–4 additional hours for a real Android/SIM adapter and public HTTPS webhook, excluding carrier/device availability.
