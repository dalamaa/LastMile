# Browser validation evidence

Run: `node scripts/browser-validation.mjs` against the public HTTPS deployment. The harness launches an isolated Google Chrome headless target and uses Chrome DevTools Protocol `Network.emulateNetworkConditions`; it does not modify system or VPS networking. The final run used `LASTMILE_BASE_URL=https://lastmile.penipex.com` with a Chrome-only resolver mapping to `158.69.216.89` because the local shell resolver is sandbox-restricted.

CDP throughput values are true bits per second: 128 Kbps = 16,000 bytes/s, 64 Kbps = 8,000 bytes/s and 16 Kbps = 2,000 bytes/s. `bodyBytes` is the sum of response `dataLength`; `encodedBytes` is CDP's encoded transfer count and is the closest available browser-level transfer measurement. Request body bytes are reported separately.

## Complete browser page load

The page deliberately performs on-demand public Phoenix market data, local position and evidence reads on load. This is therefore a full interface measurement, not the minimum order-only payload.

| Browser condition | Completion | Body bytes | Encoded transfer | Result |
|---|---:|---:|---:|---|
| 128 Kbps, 0 ms latency | 8.758 s | 54,660 B | 46,399 B | 7 successful requests |
| 64 Kbps, 0 ms latency | 11.109 s | 54,621 B | 46,360 B | 7 successful requests |
| 16 Kbps, 0 ms latency | 30.281 s | 54,698 B | 46,437 B | 7 successful requests |
| 1,024 Kbps, 1,200 ms latency | 9.225 s | 54,624 B | 46,356 B | 7 successful requests |

The page-load totals include approximately 42.9 KB of HTML/CSS/JavaScript and live API response bodies. No superiority claim against the official Phoenix interface is made: an equivalent authenticated Phoenix UI workflow was not available for a controlled comparison, and its page bundle/authentication state would not be equivalent.

## Browser-signed Phoenix workflow

Each run clicked the browser-side signing control. The browser received an unsigned Phoenix v0 message, inspected it, derived only the deterministic synthetic `taker1` demo key, signed the message with WebCrypto Ed25519, constructed the 502-byte complete transaction, and sent only signed bytes to `/api/local/relay`.

| Condition | Workflow completion | Request bodies | Response bodies | Encoded transfer | Outcome |
|---|---:|---:|---:|---:|---|
| 128 Kbps | 3.161 s | 2,457 B | 15,186 B | 16,424 B | signed order confirmed; tamper rejected |
| 64 Kbps | 5.040 s | 2,457 B | 15,186 B | 16,424 B | signed order confirmed; tamper rejected |
| 16 Kbps | 14.002 s | 2,457 B | 15,186 B | 16,424 B | signed order confirmed; tamper rejected |
| 1,024 Kbps + 1,200 ms | 7.975 s | 2,457 B | 15,186 B | 16,424 B | signed order confirmed; tamper rejected |

The workflow total includes the deliberately refreshed persistent receipt list. The request is a 502-byte complete signed transaction wrapped in a 2,457-byte JSON request; the current demo should not be presented as an optimized production bandwidth profile.

Observed in the same run:

- Position state changed from `baseLots 0` to `100` in authentic LiteSVM.
- Phoenix local signature bytes were returned; they are not public-chain signatures.
- A signature-byte mutation returned HTTP 400 and was not executed.
- Repeating identical signed bytes with the same idempotency key returned `duplicate: true`.
- Receipt recovery returned `status: submitted` and the original execution ID.
- The intentional tampered request is the one expected failed request in each workflow; all execution/recovery requests succeeded.

## Temporary disconnection and reconnection

Using the same Chrome target:

- Online position read: HTTP 200, 698 body bytes, 902 encoded bytes.
- Offline read: failed with `net::ERR_INTERNET_DISCONNECTED`, 0 transferred bytes.
- Reconnected position read: HTTP 200, 698 body bytes, 902 encoded bytes; environment reported `authentic-local-litesvm`.

This proves browser transport failure and recovery for a read path. The signed workflow itself also proves receipt recovery after the relay response because the browser performs an independent receipt lookup after submission.
