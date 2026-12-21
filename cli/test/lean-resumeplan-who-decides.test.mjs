import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readTable, route } from "../../.agents/skills/coordinate/scripts/who-decides.mjs";

// #3894 slice 4: a PM meets a scope question and reads references/who-decides.md (the table, then the steps) on either
// host. The shorter file must give the same CTO route, keep the machine-read table and the decision-file Kind syntax
// byte for byte, and keep every step the PM acts on.
const SOURCE = ".agents/skills/coordinate/references/who-decides.md";
const COPY = ".claude/skills/coordinate/references/who-decides.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// The same task read the whole file on aimain 731cd7eb, on both hosts (the copies were identical).
const BEFORE_BYTES = 2817;

// Every routing row as it stood on aimain 731cd7eb: the PM reads these and who-decides.mjs parses them.
const ROWS = [
  ["dependency-graph", "script", "which issue waits on which"],
  ["coverage", "script", "what the tests cover"],
  ["gate-result", "script", "whether the checks passed"],
  ["pipeline", "PM", "labels, queues, fix rounds, conflicts, stalls, status"],
  ["architecture", "CTO", "modules, boundaries, contracts, data shape"],
  ["scope", "CTO", "what an issue or slice includes, inside the owner's promise"],
  ["design", "CTO", "screens, flows, an API's shape"],
  ["security", "CTO", "threats, controls, what a check refuses"],
  ["technology", "CTO", "a library, service, tool or model"],
  ["scope-promise", "owner", "what the product promises its users"],
  ["customer-date", "owner", "a date promised to someone outside"],
  ["go-live", "owner", "a production deploy or making the app public"],
  ["data-restore", "owner", "restoring, migrating or rewriting real data"],
  ["residual-risk", "owner", "accepting a risk nobody fixes"],
  ["publication", "owner", "a release, a post or anything made public"],
  ["money", "owner", "spending, a paid plan or a price"],
  ["credentials", "owner", "a key, a token or an account grant"],
  ["delete", "owner", "deleting a repo, data or an account"],
];
const TABLE = ["| Kind | Who decides | Covers |", "|---|---|---|", ...ROWS.map(([k, w, c]) => `| \`${k}\` | ${w} | ${c} |`)].join("\n");

const text = read(SOURCE);
const steps = text.slice(text.indexOf("\n## How the PM uses it\n"));
const step = (n) => steps.split("\n").find((l) => l.startsWith(`${n}. `)) ?? "";

test("AC-12282106-4: WHEN the task is repeated on both hosts THEN both copies match and the read is smaller", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(bytes(text) < BEFORE_BYTES, `who-decides.md (${bytes(text)} B) is under the base (${BEFORE_BYTES} B) on each host`);
});

test("AC-12282106-4: WHEN the file is shortened THEN the machine-read table and every routing row stay intact", () => {
  assert.ok(text.includes(`\n${TABLE}\n`), "the table is unchanged, header, rows and order");
  const kinds = readTable(text);
  assert.equal(kinds.size, ROWS.length);
  for (const [kind, who] of ROWS) {
    assert.equal(kinds.get(kind), who, `${kind} routes to ${who}`);
    const r = route(kind, {}, kinds);
    assert.equal(r.who, who);
    assert.equal(r.goes, who === "script" || who === "PM", `${kind} ${r.goes ? "goes ahead" : "stops"} below Full`);
    assert.equal(route(kind, { full: true }, kinds).goes, who !== "owner", `${kind} on Full`);
  }
});

test("AC-12282106-4: WHEN a PM meets a scope question THEN the shorter file gives the same CTO route", () => {
  const r = route("scope");
  assert.equal(r.who, "CTO");
  assert.equal(r.goes, false, "below Full it waits for the CTO");
  assert.match(r.next, /file a CTO question/);
  // The decision-file and table Kind syntax the checks read.
  assert.ok(text.includes("`- **Kind:** <kind>` line after **Originator**"), "decision file Kind line");
  assert.ok(text.includes("` · Kind: <kind>` right after the Originator text"), "decisions-table Kind suffix");
  // Every step the PM acts on.
  assert.match(steps, /\*\*Builder questions take the same route:\*\* the builder asks the PM that dispatched it, the PM runs steps 1 to 4, and a CTO kind becomes a CTO question\. A builder never decides and never signs\./);
  assert.match(step(1), /\*\*Name the kind\.\*\* Two fit\? Take the lower row\./);
  assert.match(step(2), /run the script .*or decide it yourself\. Only these does a PM sign alone\./);
  assert.match(step(3), /check `docs\/decisions\/` and the research library first\. Covered\? Apply the entry and cite it/);
  assert.match(step(3), /Not covered\? Don't decide: file a CTO question with `scripts\/cto-question\.mjs draft` and keep the pipeline moving\. The CTO signs: `pr-rules\.mjs` fails one signed by a PM or a builder\./);
  assert.match(step(4), /`scripts\/owner-filter\.mjs --replay` \(#3215\).*ask only its `owner` rows.*cite `coveredBy`.*smallest question that decides it \(`ask`\); on Full, one 🛑 that pings once\./);
  assert.match(step(5), /script and PM rows run as above; .*CTO kind goes ahead on the CTO's reversible default, recorded "AI pick, not reviewed", with an ℹ️ FYI; an owner kind still stops for the owner\./);
  for (const d of ["#2390", "`scripts/who-decides.mjs`", "`pr-rules.mjs`"]) assert.ok(text.includes(d), d);
});
