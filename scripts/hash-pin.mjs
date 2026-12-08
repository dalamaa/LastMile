import { hashSixDigitPin } from "../src/twilio.mjs";

let input = "";
for await (const chunk of process.stdin) input += chunk;
const pin = input.trim();
process.stdout.write(`${hashSixDigitPin(pin)}\n`);
