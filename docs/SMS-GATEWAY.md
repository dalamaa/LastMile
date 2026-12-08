# Twilio SMS adapter

## Webhook URL

Configure the Twilio receiving number to send incoming messages with **HTTP POST** to:

`https://lastmile.penipex.com/api/sms/twilio/webhook`

Twilio must be configured to use the exact HTTPS URL above. LastMile verifies `X-Twilio-Signature` using the exact URL, the complete form-encoded parameter set and the Twilio Auth Token. The endpoint accepts Twilio's form-encoded `Body`, `From`, `To` and `MessageSid` fields.

## Required private configuration

Supply these only as private container environment variables or a secret manager; never commit them or put them in browser code:

- `TWILIO_AUTH_TOKEN` — required for inbound signature verification. This is the Auth Token from the Twilio Console, not the API key secret.
- `TWILIO_ALLOWED_FROM` — the one pre-registered trader phone in E.164 format, for example `+234…`. Keep this only in the private container environment.
- `TWILIO_PIN_HASH` — a scrypt hash of the trader's six-digit PIN. Generate it locally with `printf '%s' '123456' | node scripts/hash-pin.mjs`; never store or send the plain PIN to the server operator or commit it.
- `TWILIO_ACCOUNT_SID` — required only if outbound confirmations are enabled.
- `TWILIO_SEND_REPLY=0` — safe default; no additional outbound SMS is sent.
- `TWILIO_WEBHOOK_URL=https://lastmile.penipex.com/api/sms/twilio/webhook` — optional because this is the default, but set it explicitly if Twilio is configured through a different public hostname.

The public deployment intentionally returns HTTP `503` until `TWILIO_AUTH_TOKEN`, `TWILIO_ALLOWED_FROM` and `TWILIO_PIN_HASH` are all present. To prepare the PIN hash on a trusted machine without sending the PIN over chat or storing it in the repository:

```sh
read -rsp 'Six-digit LastMile SMS PIN: ' LASTMILE_PIN; printf '\n'
printf '%s' "$LASTMILE_PIN" | node scripts/hash-pin.mjs
unset LASTMILE_PIN
```

Install the resulting hash together with the Twilio Auth Token and the registered Nigerian sender in the private environment for the LastMile container. Do not place those values in `public/`, screenshots, browser requests or public logs. The deployment keeps outbound replies disabled by default, so an Account SID is not required for inbound execution.

The complete interactive activation command is:

```sh
./scripts/activate-twilio.sh
```

It prompts locally, writes the private env file over SSH stdin to the existing `ubuntu` account's `~/.lastmile/twilio.env` (`700` directory, `600` file), runs a canary, replaces only the LastMile container, and verifies that the public endpoint returns HTTP `403` for an unsigned probe. It does not use `/root` or change global server permissions. That `403` is the expected ready state; HTTP `503` means credentials are not installed.

To enable an outbound receipt later, set `TWILIO_SEND_REPLY=1` and provide `TWILIO_ACCOUNT_SID`. That uses the same Auth Token and may incur Twilio SMS charges. The inbound webhook itself returns an empty TwiML response and does not send a second message by default.

## Command and authorization

For today's demonstration, the verified sender is paired server-side with one synthetic demo trading account. The trader does not need to open the website or retrieve a capability during an outage. The server resolves the account and delegated capability from the verified sender after PIN validation.

Send this exact command from the registered phone:

`LONG SOL 1 PIN <SIX_DIGIT_PIN>`

The adapter expands that compact command server-side to the existing bounded command using the configured demo price guard (`TWILIO_PRICE_LIMIT`, default `200`) and a five-minute authorization expiry (`TWILIO_COMMAND_TTL_SECONDS`, default `300`).

Read the position without changing it:

`POS PIN <SIX_DIGIT_PIN>`

The supported compact trade forms are `LONG`, `SHORT`, `REDUCE` and `CLOSE` on `SOL`; `CLOSE SOL PIN <PIN>` omits quantity. The six-digit PIN is required on every command. The sender number and PIN are checked before server-side account resolution. Failed authentication is rate-limited; expired permissions, malformed commands and duplicate `MessageSid` values are rejected.

The existing command interpreter enforces the action, SOL market, quantity, price protection, capability and expiry. The gateway then creates and consumes the existing one-use Phoenix position permission in the authentic local LiteSVM harness. It does not submit to mainnet.

## Verification and replay behavior

The adapter rejects invalid Twilio signatures before command processing. It uses `MessageSid` as the event key and stores the event before asynchronous execution, so Twilio retries do not execute the same message twice. The visitor-scoped `/demo` SMS panel displays only redacted command text plus signature verification, sender verification, PIN validation, interpretation status, before/after position, Phoenix receipt and any optional reply status. Authorization tokens, phone numbers and PINs are never shown in that public panel.

`LASTMILE TEST` is useful for verifying carrier ingress but is intentionally rejected by the trading grammar and does not execute. Do not send it again when testing a trade; use the compact command above.

## Environment boundary

SMS delivery is real only at the Twilio carrier-to-webhook boundary. The resulting trade evidence is authentic Phoenix program execution in local LiteSVM against synthetic collateral. `ENABLE_MAINNET_SUBMIT=0` remains enforced in the public deployment.

The compatibility endpoint `POST /api/sms/webhook` is retained for existing local tests, but Twilio production traffic must use the signed endpoint above.
