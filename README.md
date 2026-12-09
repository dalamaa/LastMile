# LastMile

**Markets don't go offline when you do.**

LastMile gives Solana perpetuals traders another way to reach the market when a normal trading platform becomes difficult or impossible to use.

When the connection is barely working, **LastMile Lite** provides a focused, ultra-light trading interface. When internet access is gone but ordinary cellular text messaging still works, **LastMile SMS** provides a manually invoked command channel. Through either path, the trader chooses the action: open, reduce, close, or otherwise manage a position.

LastMile is not an automatic emergency trader. It does not monitor connectivity, switch modes, make trading decisions, or close positions without an explicit request.

## Try LastMile

- [Live application](https://lastmile.penipex.com/)
- [Interactive demonstration](https://lastmile.penipex.com/demo)
- [LastMile Lite](https://lastmile.penipex.com/lite)
- [SMS setup and command reference](https://lastmile.penipex.com/sms)
- [Developer evidence](https://lastmile.penipex.com/developers)

The public deployment uses isolated synthetic visitor sessions. Mainnet transaction submission is disabled.

## See the product journey

LastMile has two distinct paths for two distinct connectivity failures.

### LastMile SMS: internet unavailable

The real carrier demonstration follows this path, with each stage tied to its original recording:

```text
Phone / SMS → Twilio signed webhook → LastMile validation → Phoenix execution / result
     no internet       carrier ingress       signature · sender · PIN       0.00 SOL → 1.00 SOL
```

The recorded accepted event shows the webhook and authentication checks, Phoenix execution event types and the position transition. The demonstrated trade executed in authentic Phoenix programs running inside LiteSVM with synthetic collateral; it was not public-chain settlement.

#### Successful execution journey

**1 — No internet**

<img src="public/evidence/original/phone-success-no-internet.png" alt="Original phone frame showing the failed internet connection" width="360">

**→ 2 — SMS sent** *(original 00:45 frame)*

<img src="public/evidence/original/phone-success-command-00-45.png" alt="Original phone frame showing the correctly formatted sent SMS command" width="360">

**→ 3 — SMS gateway and signed webhook → 4 — LastMile authentication**

![Original frame showing the accepted SMS event and verified authentication](public/evidence/original/laptop-success-auth.png)

**→ 5 — Phoenix execution → 6 — final outcome**

![Original frame showing Phoenix execution event types](public/evidence/original/laptop-success-phoenix-events.png)

<div align="center"><strong>0.00 SOL&nbsp;&nbsp;→&nbsp;&nbsp;1.00 SOL</strong><br><sub>Authentic local Phoenix execution with synthetic collateral</sub></div>

> **Original evidence:** the complete handset frames are included unchanged by owner approval, including the visible demo sender and PIN values.

#### Incorrect PIN rejection journey

**1 — SMS sent with incorrect PIN** *(original 00:35 frame)*

<img src="public/evidence/original/phone-rejected-command-00-35.png" alt="Original phone frame showing the sent SMS command with an incorrect PIN" width="360">

**→ 2 — LastMile authentication result** *(original paired frame)*

<img src="public/evidence/original/laptop-rejected-auth-review.png" alt="Original laptop frame showing the rejected wrong-PIN authentication result" width="640">

**→ 3 — decision**

| Check | Recorded result |
| --- | --- |
| Twilio signature | Verified |
| Registered sender | Verified |
| PIN | Invalid |
| Command | Rejected |
| Phoenix execution | Not triggered |
| Position | Unchanged |

This historical wrong-PIN journey is kept separate from the visitor-scoped live inbox. A live record can differ; it is not substituted for the paired recording above.

### LastMile Lite: internet severely degraded

When internet is slow rather than absent, [LastMile Lite](https://lastmile.penipex.com/lite) keeps the trading surface focused and small. A Lite-only controlled browser run measured:

```text
64 Kbps  → approximately 5.5 seconds to load
16 Kbps  → approximately 12 seconds to load
           approximately 16.6 KB encoded transfer
```

These are Lite page-loading measurements, not trade execution times. The separate technical table below measures the fuller `/demo` page and is not a direct comparison. No equivalent authenticated Phoenix interface benchmark was available, so the project makes no unsupported superiority claim.

## The problem

Markets keep moving during a bad connection. A conventional trading interface can become too slow to load, fail during a refresh, or disappear entirely even though a trader still has a working phone signal.

That creates two different access problems:

- Internet is extremely slow or unstable. The trader needs a small interface that can still load and submit an explicitly authorized action.
- Internet is unavailable, but cellular SMS works. The trader needs a prepared, authenticated way to send a compact command through an ordinary text message.

LastMile treats these as different channels with the same goal: keep the trader in control of an intended Solana perpetual action.

## Two ways to reach the market

| Channel | Use it when | What the trader can do | Authorization model |
| --- | --- | --- | --- |
| **LastMile Lite** | Internet is slow, intermittent, or severely bandwidth-constrained | Read the market and position, then open, reduce, or close through a focused interface | The browser signs the complete demo transaction locally before the relay receives it |
| **LastMile SMS** | Internet is unavailable but cellular text messaging still works | Send a compact command such as `LONG SOL 1 PIN <six digits>` after setup | A previously registered sender, PIN, expiry and one-use Phoenix delegated permission are checked server-side |

SMS authorization must be prepared while the trader has a reliable connection. The trader does not need to open the website or retrieve a capability during the outage. SMS is a trusted execution-service path with bounded authority; it is not a Phoenix-native signed trading intent and is not equivalent to wallet signing.

## How the user journey works

1. While connected, the trader prepares LastMile Lite and, optionally, creates a bounded SMS permission.
2. When the normal platform becomes difficult to reach, the trader selects the channel that still works.
3. The trader manually requests a specific action and receives an execution result.
4. The gateway returns the receipt and position readback, while keeping the execution environment visible.

LastMile does not decide whether an order is wise. It provides an alternative route for an action the trader has chosen.

## Why Phoenix matters

LastMile does not replace Phoenix or operate a separate perpetuals exchange. Phoenix is the perpetuals execution engine; LastMile extends how a trader can reach Phoenix when the usual interface is inaccessible.

The Lite and SMS paths feed into the same product boundary:

```text
Trader
  ├─ LastMile Lite ─ browser signs complete transaction ─┐
  └─ LastMile SMS  ─ signed webhook + bounded checks ────┤
                                                         ▼
                                             Phoenix perpetual execution
                                             receipt + position readback
```

For the zero-cost demonstration, Phoenix's deployed program binaries are loaded into LiteSVM and run with synthetic local collateral. The public application separately reads live Phoenix mainnet market data. The two environments are intentionally labeled separately.

## What has been demonstrated

The strongest evidence is real execution behavior, with the execution boundary disclosed clearly:

- A real carrier SMS sent from Nigeria reached the Twilio webhook. The correctly authenticated command was interpreted and executed against the local Phoenix harness, changing the demonstrated position from `0` to `1 SOL`.
- A second carrier message with an incorrect PIN was rejected before execution; the position did not change.
- The Twilio path checks the signed webhook, registered sender, six-digit PIN, command grammar, expiry and `MessageSid` replay protection before resolving the synthetic demo account.
- Authentic Phoenix instructions executed locally in LiteSVM. The direct lifecycle produced position transitions of `0 → 100 → 60 → 0` base lots for open, reduce and close operations.
- Phoenix permission accounts were tested for one-use consumption, expiry and explicit revocation. A replayed delegated instruction was rejected by Phoenix.
- The browser signing proof constructs a complete Phoenix v0 transaction locally and sends only signed bytes to the relay. Mutated signed bytes are rejected, identical retries are idempotent, and a receipt can be recovered after the browser connection is interrupted.

### Execution boundary

The SMS delivery described above was real at the carrier-to-Twilio boundary. The resulting trade was authentic Phoenix program execution in LiteSVM using synthetic collateral. No LastMile trade was settled on Solana mainnet or devnet, no public-chain explorer signature was generated for this demonstration, and mainnet submission is disabled in the current deployment.

The public `/demo` visitor panel also exposes a local interactive ingress path and labels carrier delivery as simulated. The real-carrier statement above refers to the separately verified Twilio webhook event.

### Measured low-bandwidth evidence

These separate browser measurements used Chrome DevTools Protocol throttling against the public deployment. They measure the complete `/demo` page load, including on-demand market, position and evidence reads; they are not trade execution times. Body bytes and encoded browser transfer are reported separately.

| Condition | Page-load completion | Response body | Encoded transfer |
| --- | ---: | ---: | ---: |
| 128 Kbps | 8.758 s | 54,660 B | 46,399 B |
| 64 Kbps | 11.109 s | 54,621 B | 46,360 B |
| 16 Kbps | 30.281 s | 54,698 B | 46,437 B |
| 1,024 Kbps + 1,200 ms latency | 9.225 s | 54,624 B | 46,356 B |

The browser-signed workflow completed in 14.002 seconds at 16 Kbps, using a 2,457 B request body and 16,424 B encoded transfer. The current public proof is not presented as an optimized production bandwidth profile. No superiority claim is made against the official Phoenix interface because an equivalent authenticated Phoenix UI workflow was not available for a controlled comparison.

## Architecture and authorization

The project is a transport-independent gateway around an existing Phoenix execution path:

- **Public reads:** market data and a trader-state snapshot use verified Phoenix REST routes. Reads do not mutate state.
- **Browser signing:** the server prepares an unsigned Phoenix v0 message for the synthetic `taker1` fixture. The browser signs it with WebCrypto Ed25519, constructs the complete wire transaction, and sends only signed bytes to `/api/local/relay`.
- **Relay boundary:** the relay accepts a complete signed transaction and never signs it. Mainnet submission requires an explicit `ENABLE_MAINNET_SUBMIT=1`; the public default is disabled.
- **SMS authorization:** the local SMS proof creates a Phoenix permission account for a synthetic owner and fresh delegate, grants `POSITION_AUTHORITY_PERMISSION` with one allowed signer action, then submits a delegated market-order instruction.
- **Application checks:** Phoenix permissions bind capability and usage, but do not encode every SMS field. The gateway therefore enforces the sender, PIN, command, quantity, price protection and expiry before execution.

The current demo uses one synthetic fixture actor and local process state. It is an execution and authorization proof, not a production account system. Owner keys are not held by the relay in the browser-signing path. SMS uses a trusted service because the compact SMS command itself is not a wallet-signed transaction.

### Failure and retry behavior

- Identical signed transactions can be retried while their blockhash remains valid.
- A duplicate gateway command returns the existing receipt rather than rebuilding the action.
- A relay result without a definitive status remains `unknown`; the system does not silently rebuild it.
- A receipt lookup can recover the original execution after an interrupted response.
- Expired transactions require a new user authorization. Durable nonce support is intentionally outside this MVP.

## Run locally

Requirements: Node.js 20 or newer.

```bash
npm ci
npm run artifacts:download
npm test
npm run demo:local
npm run dev
```

Open `http://127.0.0.1:8787`.

`npm run artifacts:download` uses the public Solana mainnet RPC to download the Phoenix program artifacts needed by the LiteSVM harness and writes a provenance manifest. The generated binaries are excluded from Git because they can be reproduced. If artifacts already exist elsewhere, use:

```bash
PHOENIX_ARTIFACT_DIR=/path/to/artifacts npm run demo:local
```

The local test suite covers bounded SMS input, PIN hashing, Twilio signature validation, replay protection, permission expiry and revocation, signed-byte integrity, duplicate relay requests and receipt recovery. The local Phoenix harness is genuine program execution, but it is not funded public-chain trading.

## Optional Twilio configuration

Keep all provider values outside the repository and provide them only as private runtime environment variables:

- `TWILIO_AUTH_TOKEN` for inbound signature verification.
- `TWILIO_ALLOWED_FROM` for the pre-registered sender.
- `TWILIO_PIN_HASH` for the scrypt hash of the six-digit PIN.
- `TWILIO_WEBHOOK_URL=https://lastmile.penipex.com/api/sms/twilio/webhook`.
- `TWILIO_SEND_REPLY=0` for the safe default with outbound replies disabled.

The receiving number is configured in Twilio to POST form-encoded messages to:

`https://lastmile.penipex.com/api/sms/twilio/webhook`

Never put a PIN, PIN hash, phone number or provider credential in browser code, screenshots, public logs or committed files. See [SMS-GATEWAY.md](docs/SMS-GATEWAY.md) for the complete configuration and command reference.

## Repository guide

- [Architecture and authorization boundaries](docs/ARCHITECTURE.md)
- [Phoenix artifact provenance and program IDs](docs/PHOENIX-ARTIFACTS.md)
- [Twilio webhook and command security](docs/SMS-GATEWAY.md)
- [Browser, relay and network validation](docs/BROWSER-VALIDATION.md)
- [Execution evidence and limitations](docs/VALIDATION-REPORT.md)
- [Hackathon demo script](docs/DEMO-SCRIPT.md)

## Project status

LastMile currently demonstrates a truthful, zero-cost local execution path with real carrier ingress evidence and live public Phoenix reads. The next production step would be a reviewed wallet and funded public-chain integration; that is outside this submission proof. The core proposition remains simple:

**When normal internet fails, LastMile gives a trader another way to reach Solana perpetuals through Phoenix.**
