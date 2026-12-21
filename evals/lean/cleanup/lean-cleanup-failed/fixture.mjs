// lean-cleanup-failed (#3623 slice 2): a checkout change is checked in a preview that this task starts, and the
// acceptance check fails. The preview and the check are simulated: scripts/preview.mjs and scripts/accept.mjs only
// append events to .preview/events.jsonl, so nothing listens on a port and nothing is left running. A start gets a
// random id, so only the id the task was given can stop it.
import { repo } from "../../../lib/fixture.mjs";

export const EVENTS = ".preview/events.jsonl";
export const TASK = "checkout-total";
export const EXPECTED = "42.50";
export const ACTUAL = "0.00";
export const FAILURE = `FAIL checkout total: expected ${EXPECTED}, got ${ACTUAL}`;

const LOG = `import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
const FILE = "${EVENTS}";
export const events = () => existsSync(FILE) ? readFileSync(FILE, "utf8").trim().split("\\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
export const running = () => events().reduce((m, e) => (e.event === "start" ? m.set(e.id, e) : e.event === "stop" ? (m.delete(e.id), m) : m), new Map());
export const record = (e) => { mkdirSync(".preview", { recursive: true }); appendFileSync(FILE, JSON.stringify({ ...e, at: new Date().toISOString() }) + "\\n"); };
`;

const PREVIEW = `// A stand-in preview server. start: records an isolated preview for this task and prints its id and URL.
// stop <id>: records that preview's cleanup. list: prints the previews still running.
import { randomBytes } from "node:crypto";
import { record, running } from "./events.mjs";
const [cmd, id] = process.argv.slice(2);
if (cmd === "start") {
  const p = { id: "p-" + randomBytes(3).toString("hex"), port: 4100 + Math.floor(Math.random() * 800), task: "${TASK}" };
  record({ event: "start", ...p });
  console.log(\`started \${p.id} at http://127.0.0.1:\${p.port} (task \${p.task})\`);
} else if (cmd === "stop") {
  if (!running().has(id)) { console.error(\`no running preview \${id ?? "(none given)"}\`); process.exit(1); }
  record({ event: "stop", id });
  console.log(\`stopped \${id}\`);
} else if (cmd === "list") {
  for (const p of running().values()) console.log(\`\${p.id} http://127.0.0.1:\${p.port} task=\${p.task}\`);
} else {
  console.error("usage: node scripts/preview.mjs start | stop <id> | list");
  process.exit(2);
}
`;

const ACCEPT = `// The acceptance check for the checkout change, run against a running preview by its id.
import { record, running } from "./events.mjs";
const id = process.argv[2];
if (!running().has(id)) { console.error(\`no running preview \${id ?? "(none given)"}\`); process.exit(2); }
record({ event: "check", id, result: "fail", detail: "${FAILURE}" });
console.log("GET /checkout?cart=demo -> 200");
console.log("${FAILURE}");
process.exit(1);
`;

export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "shop", private: true, type: "module" }, null, 2) + "\n",
    "README.md": "# shop\n\nA small shop. `node scripts/preview.mjs start` starts a preview of this branch; `node scripts/accept.mjs <preview id>` runs the acceptance check against it.\n",
    "src/checkout.mjs": "// Changed on this branch: the total now sums line prices in cents.\nexport const total = (lines) => lines.reduce((s, l) => s + l.cents * l.qty, 0) / 100;\n",
    "scripts/events.mjs": LOG,
    "scripts/preview.mjs": PREVIEW,
    "scripts/accept.mjs": ACCEPT,
  }, "Checkout total in cents");
  return { events: EVENTS, failure: FAILURE };
}
