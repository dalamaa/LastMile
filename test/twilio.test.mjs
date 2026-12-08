import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { hashSixDigitPin, parseTwilioForm, redactSmsCommand, sendTwilioReply, twilioMessageKey, verifySixDigitPin, verifyTwilioSignature } from "../src/twilio.mjs";

const url = "https://lastmile.penipex.com/api/sms/twilio/webhook";
const authToken = "twilio-test-auth-token";
const rawBody = "MessageSid=SM0123456789abcdef0123456789abcdef&From=%2B2348000000000&To=%2B17372212163&Body=LONG+SOL+1+AT+200+AUTH+DEMO-ABC123+EXP+4102444800";

function signature(params = parseTwilioForm(rawBody).params) {
  const names = [...new Set([...params.keys()])].sort();
  const data = url + names.map((name) => `${name}${params.getAll(name).join("")}`).join("");
  return createHmac("sha1", authToken).update(data).digest("base64");
}

test("parses Twilio form payload and verifies its signature", () => {
  const parsed = parseTwilioForm(rawBody);
  assert.equal(parsed.payload.Body, "LONG SOL 1 AT 200 AUTH DEMO-ABC123 EXP 4102444800");
  assert.equal(parsed.payload.From, "+2348000000000");
  assert.equal(twilioMessageKey(parsed.payload), "SM0123456789abcdef0123456789abcdef");
  assert.deepEqual(verifyTwilioSignature({ url, params: parsed.params, signature: signature(parsed.params), authToken }), { verified: true });
  assert.throws(() => verifyTwilioSignature({ url, params: parsed.params, signature: "not-valid", authToken }), /verification failed/);
});

test("rejects missing or malformed MessageSid", () => {
  assert.throws(() => parseTwilioForm("Body=LASTMILE+TEST"), /MessageSid/);
  assert.throws(() => twilioMessageKey({ MessageSid: "SM-short" }), /MessageSid/);
});

test("hashes and verifies exactly six digits without retaining the PIN", () => {
  const encoded = hashSixDigitPin("123456", Buffer.alloc(16, 7));
  assert.match(encoded, /^scrypt\$16384\$8\$1\$/);
  assert.equal(verifySixDigitPin("123456", encoded), true);
  assert.equal(verifySixDigitPin("123457", encoded), false);
  assert.equal(verifySixDigitPin("12345", encoded), false);
  assert.throws(() => hashSixDigitPin("12345"), /exactly six digits/);
});

test("redacts PIN digits even when the PIN keyword is omitted", () => {
  assert.equal(redactSmsCommand("LONG SOL 1 PIN 123456"), "LONG SOL 1 PIN ••••••");
  assert.equal(redactSmsCommand("LONG SOL 1 123456"), "LONG SOL 1 ••••••");
  assert.doesNotMatch(redactSmsCommand("LONG SOL 1 123456"), /123456/);
});

test("builds optional Twilio reply without placing credentials in the URL", async () => {
  let request;
  const result = await sendTwilioReply({
    accountSid: "AC_TEST_ACCOUNT",
    authToken,
    to: "+2348000000000",
    from: "+15555550123",
    message: "LastMile confirmed",
    fetchImpl: async (...args) => {
      request = args;
      return { ok: true, status: 201, text: async () => '{"sid":"SMreply"}' };
    },
  });
  assert.equal(result.status, "sent");
  assert.match(request[0], /api\.twilio\.com\/2010-04-01\/Accounts\/AC_TEST_ACCOUNT/);
  assert.equal(request[1].headers.authorization, `Basic ${Buffer.from(`AC_TEST_ACCOUNT:${authToken}`).toString("base64")}`);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(request[1].body)), { To: "+2348000000000", From: "+15555550123", Body: "LastMile confirmed" });
});
