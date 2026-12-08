import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";

const rpcUrl = process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
const outputDir = process.env.PHOENIX_ARTIFACT_DIR || join(process.cwd(), "artifacts");

const programs = [
  {
    name: "phoenixEternal",
    filename: "phoenix_eternal.so",
    programId: "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih",
    programData: "B5ayDaz9HegiNZqYeBtcFqfZBVSGwjB2CJgHshoSfMQg",
  },
  {
    name: "ember",
    filename: "phoenix_ember.so",
    programId: "EMBERpYNE6ehWmXymZZS2kiFmCa9V5dp14e1iduM5qy",
    programData: "FMQDVS8VXVWiDDpLce8XBC7UyUqye4x6nFABARvoKkjS",
  },
  {
    name: "flight",
    filename: "phoenix_flight.so",
    programId: "F1ightu9cujFYo34k9CabifLrJT8qzfDVM2Q7BqhJn2W",
    programData: "Do1Vzg6jQ8fGBA32n9NZ4XEjPz4F9H5TLyZUJZyhPk9Y",
  },
  {
    name: "hawkeye",
    filename: "phoenix_hawkeye.so",
    programId: "RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj",
    programData: "Gv1WgG864CQqF5vedJVbpnhpRpRbTW1A7SyARzSw9B4Y",
  },
  {
    name: "flicker",
    filename: "phoenix_flicker.so",
    programId: "FLickryJ5sBSyBRj7sSzMnsP93jvPxEqNKjvG49q9CEU",
    programData: "EEQUmgjpA756qT8yThPRTABSAcThnPhgXhqMKitkpT5V",
  },
];

async function rpc(method, params) {
  const response = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!response.ok) throw new Error(`RPC HTTP ${response.status}`);
  const body = await response.json();
  if (body.error) throw new Error(`${body.error.code}: ${body.error.message}`);
  return body.result;
}

await mkdir(outputDir, { recursive: true });
const manifest = {
  generatedAt: new Date().toISOString(),
  rpcUrl,
  extraction: "getAccountInfo(programData, encoding=base64), strip the 45-byte upgradeable-loader header",
  programs: [],
};

for (const program of programs) {
  const result = await rpc("getAccountInfo", [program.programData, { encoding: "base64", commitment: "confirmed" }]);
  if (!result?.value?.data?.[0]) throw new Error(`No account data returned for ${program.programData}`);
  const raw = Buffer.from(result.value.data[0], "base64");
  const elf = raw.subarray(45);
  if (elf.subarray(0, 4).toString("ascii") !== "\u007fELF") {
    throw new Error(`${program.name}: extracted data is not an ELF binary`);
  }
  const path = join(outputDir, program.filename);
  await writeFile(path, elf);
  const sha256 = createHash("sha256").update(elf).digest("hex");
  const deploymentSlot = raw.readBigUInt64LE(4).toString();
  manifest.programs.push({ ...program, path: relative(process.cwd(), path), deploymentSlot, rpcContextSlot: result.context?.slot ?? null, rawAccountBytes: raw.length, elfBytes: elf.length, sha256 });
  console.log(`${program.name}: ${elf.length} bytes sha256=${sha256}`);
}

await writeFile(join(outputDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Wrote ${manifest.programs.length} authentic Phoenix artifacts to ${outputDir}`);
