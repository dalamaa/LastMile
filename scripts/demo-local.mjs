import { PhoenixLocalEngine } from "../src/phoenix-local.mjs";

const engine = new PhoenixLocalEngine({ artifactDir: process.env.PHOENIX_ARTIFACT_DIR });
const ready = await engine.initialize();
console.log(JSON.stringify({ environment: "authentic-local-litesvm", ...ready }, null, 2));

const before = await engine.position();
const opened = await engine.executeDirect({ side: "LONG", quantity: 1, priceLimit: 200 });
const reduced = await engine.executeDirect({ side: "SHORT", quantity: 0.4, priceLimit: 100, reduceOnly: true });
const closed = await engine.executeDirect({ side: "SHORT", quantity: 0.6, priceLimit: 100, reduceOnly: true });

console.log(JSON.stringify({ before, opened, reduced, closed }, null, 2));
const delegated = await engine.executeDelegated({ side: "LONG", quantity: 1, priceLimit: 200 });
console.log(JSON.stringify({ delegatedPermissionEvidence: delegated }, null, 2));
