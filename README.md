# LastMile

**Markets don't go offline when you do.**

LastMile is a transport-independent execution gateway for manually authorized Solana perpetual actions. It provides a lightweight trading path, a signed-transaction relay, and an SMS command adapter while keeping the execution authority bounded and the user's private key off the relay.

## Public demo

- [Landing page](https://lastmile.penipex.com/)
- [Lightweight trading interface](https://lastmile.penipex.com/lite)
- [SMS setup and command reference](https://lastmile.penipex.com/sms)
- [Interactive demonstration](https://lastmile.penipex.com/demo)
- [Developer evidence](https://lastmile.penipex.com/developers)

The public deployment uses isolated synthetic visitor sessions, keeps mainnet submission disabled, and labels local execution and carrier-delivery evidence explicitly.

## What is demonstrated

- Authentic Phoenix perpetual-program instructions execute locally in LiteSVM using deployed Phoenix program binaries and synthetic collateral.
- A browser-side synthetic signer constructs a complete transaction locally and sends only authorized signed bytes to the relay.
- The relay never receives a private key; altered signed bytes and duplicate submissions are rejected.
- A Twilio form webhook verifies `X-Twilio-Signature`, sender registration, a six-digit PIN and `MessageSid` replay protection.
- Real carrier SMS delivery to Twilio was verified during development. The resulting trade evidence is local LiteSVM execution, not a public-mainnet trade.

Phoenix permission accounts provide bounded, expiring, consumable authority, but do not cryptographically encode every SMS field. The SMS adapter therefore remains a trusted execution service with application-level command, price and expiry checks; it is not a Phoenix-native signed SMS intent.

## Run locally

Requirements: Node.js 20 or newer.

```bash
npm ci
npm run artifacts:download
npm test
npm run demo:local
npm run dev
```

Open `http://127.0.0.1:8787`. The free artifact download uses the public Solana RPC and writes the required Phoenix binaries to `artifacts/`; the binaries are intentionally excluded from Git because they are reproducible generated artifacts. If they already exist elsewhere, use `PHOENIX_ARTIFACT_DIR=/path/to/artifacts npm run demo:local`.

For a local Twilio configuration, keep credentials outside the repository and provide `TWILIO_AUTH_TOKEN`, `TWILIO_ALLOWED_FROM`, `TWILIO_PIN_HASH`, and `TWILIO_WEBHOOK_URL` through the runtime environment. `TWILIO_SEND_REPLY=0` and `ENABLE_MAINNET_SUBMIT=0` are the safe demo defaults. Never put a PIN, PIN hash, phone number or provider credential in browser code or committed files.

## Repository guide

- [Architecture and authorization boundaries](docs/ARCHITECTURE.md)
- [Phoenix artifact provenance and program IDs](docs/PHOENIX-ARTIFACTS.md)
- [Twilio webhook and command security](docs/SMS-GATEWAY.md)
- [Browser, relay and network validation](docs/BROWSER-VALIDATION.md)
- [Execution evidence and limitations](docs/VALIDATION-REPORT.md)
- [Hackathon demo script](docs/DEMO-SCRIPT.md)

The test suite is run with `npm test`. It covers malformed and bounded SMS input, PIN hashing, Twilio signature validation, replay protection, delegated permission expiry/revocation, signed-byte integrity, duplicate relay requests and receipt recovery. The local Phoenix harness is an authentic program-execution test environment; it is not a substitute for funded public-mainnet trading.
