import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

function constantTimeBase64Equal(left, right) {
  const a = Buffer.from(String(left || ""), "utf8");
  const b = Buffer.from(String(right || ""), "utf8");
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

function xmlEscape(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/**
 * Twilio signs the absolute webhook URL followed by sorted form parameter
 * names and their values, using the account Auth Token and HMAC-SHA1.
 */
export function verifyTwilioSignature({ url, params, signature, authToken }) {
  if (!authToken) throw new Error("Twilio Auth Token is not configured");
  if (!url || typeof url !== "string") throw new Error("Twilio webhook URL is not configured");
  const values = params instanceof URLSearchParams ? params : new URLSearchParams(Object.entries(params || {}));
  const sortedNames = [...new Set([...values.keys()])].sort();
  const data = url + sortedNames.map((name) => `${name}${values.getAll(name).join("")}`).join("");
  const expected = createHmac("sha1", authToken).update(data).digest("base64");
  if (!constantTimeBase64Equal(expected, signature)) throw new Error("Twilio webhook signature verification failed");
  return { verified: true };
}

export function parseTwilioForm(rawBody) {
  if (typeof rawBody !== "string" || !rawBody) throw new Error("Twilio webhook body is empty");
  const params = new URLSearchParams(rawBody);
  const payload = Object.fromEntries(params.entries());
  const messageSid = payload.MessageSid || payload.SmsSid;
  if (!messageSid || !/^SM[0-9a-f]{20,64}$/i.test(messageSid)) throw new Error("Twilio MessageSid is missing or invalid");
  if (typeof payload.Body !== "string" || payload.Body.length === 0 || payload.Body.length > 240) throw new Error("Twilio Body must be between 1 and 240 bytes");
  return { params, payload: { ...payload, MessageSid: messageSid } };
}

export function twilioMessageKey(payload) {
  const key = String(payload?.MessageSid || "");
  if (!/^SM[0-9a-f]{20,64}$/i.test(key)) throw new Error("Twilio MessageSid is missing or invalid");
  return key;
}

export function redactSmsCommand(command) {
  return String(command || "")
    .replace(/(\bAUTH\s+)[A-Z0-9-]+/gi, "$1•••")
    .replace(/(\bPIN\s+)\d{6}\b/gi, "$1••••••")
    .replace(/\b\d{6}\b/g, "••••••");
}

export function redactPhone(value) {
  const phone = String(value || "");
  if (phone.length < 5) return "redacted";
  return `${phone.slice(0, 3)}••••${phone.slice(-3)}`;
}

export function twimlResponse(message = "") {
  const body = message ? `<Message>${xmlEscape(message)}</Message>` : "";
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`;
}

export function hashSixDigitPin(pin, salt = randomBytes(16)) {
  if (!/^\d{6}$/.test(String(pin || ""))) throw new Error("PIN must be exactly six digits");
  const derived = scryptSync(String(pin), salt, 32, { N: 16_384, r: 8, p: 1, maxmem: 32 * 1024 * 1024 });
  return `scrypt$16384$8$1$${Buffer.from(salt).toString("hex")}$${derived.toString("hex")}`;
}

export function verifySixDigitPin(pin, encoded) {
  if (!/^\d{6}$/.test(String(pin || "")) || typeof encoded !== "string") return false;
  const match = encoded.match(/^scrypt\$(\d+)\$(\d+)\$(\d+)\$([0-9a-f]{32})\$([0-9a-f]{64})$/i);
  if (!match) return false;
  const [, n, r, p, saltHex, expectedHex] = match;
  let derived;
  try {
    derived = scryptSync(String(pin), Buffer.from(saltHex, "hex"), 32, { N: Number(n), r: Number(r), p: Number(p), maxmem: 32 * 1024 * 1024 });
  } catch {
    return false;
  }
  const expected = Buffer.from(expectedHex, "hex");
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

export async function sendTwilioReply({ accountSid, authToken, to, from, message, fetchImpl = fetch }) {
  if (!accountSid || !authToken) return { status: "not-configured" };
  if (!to || !from) return { status: "not-sent", reason: "Twilio From/To was not present" };
  const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`;
  const body = new URLSearchParams({ To: to, From: from, Body: String(message || "").slice(0, 480) });
  const basic = Buffer.from(`${accountSid}:${authToken}`).toString("base64");
  const response = await fetchImpl(endpoint, {
    method: "POST",
    headers: { authorization: `Basic ${basic}`, "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const responseText = await response.text();
  if (!response.ok) throw new Error(`Twilio reply failed (${response.status}): ${responseText.slice(0, 240)}`);
  return { status: "sent", response: responseText ? JSON.parse(responseText) : null };
}
