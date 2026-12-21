import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3894 slice 4: routing a recorded choice reads coordinate/references/who-decides.md whole, on either host (the table
// and the steps). The shorter file sends a PM's scope question down the same CTO route, leaves the machine-read table and
// the decision file syntax as they were, and both host copies stay identical.
const SOURCE = ".agents/skills/coordinate/references/who-decides.md";
const COPY = ".claude/skills/coordinate/references/who-decides.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The file's UTF-8 bytes on aimain ca1dc10d, the same on both hosts. The task reads no other file.
const BEFORE_BYTES = 2817;
// Every routing row on aimain ca1dc10d, which scripts/who-decides.mjs reads.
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

const text = read(SOURCE);
const step = (n) => text.split("\n").find((l) => l.startsWith(`${n}. **`)) ?? "";

test("AC-12282106-4: WHEN routing a recorded choice is repeated on both hosts THEN it reads fewer bytes from identical copies", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  for (const p of [SOURCE, COPY]) {
    const bytes = Buffer.byteLength(read(p), "utf8");
    assert.ok(bytes < BEFORE_BYTES, `${p} is ${bytes} B, under ${BEFORE_BYTES} B`);
  }
});

test("AC-12282106-4: WHEN the file is shortened THEN the machine-read table keeps every routing row, in order", () => {
  const table = text.split("\n").filter((l) => l.startsWith("| `"));
  assert.ok(text.includes("| Kind | Who decides | Covers |\n|---|---|---|\n"), "the table header stays");
  assert.deepEqual(table, ROWS.map(([kind, who, covers]) => `| \`${kind}\` | ${who} | ${covers} |`));
  assert.ok(text.includes("`scripts/who-decides.mjs` reads the same rows"), "the script still reads this table");
  assert.ok(text.includes("Edit a row here and both follow."));
});

test("AC-12282106-4: WHEN a PM meets a scope question THEN the same CTO route follows, with the decision file syntax intact", () => {
  assert.ok(text.includes("A decision file names its kind on a `- **Kind:** <kind>` line after **Originator**."));
  assert.ok(text.includes("A decisions-table row ends its last cell with ` · Kind: <kind>`, right after the Originator text."));
  assert.ok(step(1).includes("**Name the kind.** Two fit? Take the lower row."));
  assert.ok(step(2).includes("**Script or PM:** run the script (its output stands), or decide it yourself. Only these does a PM sign alone."));
  assert.ok(step(3).startsWith("3. **CTO:** check `docs/decisions/` and the research library first."));
  for (const s of ["Covered? Apply the entry and cite it (`decision <id>` or the library entry).",
    "Not covered? Don't decide: file a CTO question with `scripts/cto-question.mjs draft` and keep the pipeline moving.",
    "The CTO signs: `pr-rules.mjs` fails one signed by a PM or a builder."]) {
    assert.ok(step(3).includes(s), `step 3 keeps ${s}`);
  }
  assert.ok(step(4).includes("First run `scripts/owner-filter.mjs --replay` (#3215)"), "the owner step keeps its filter first");
  assert.ok(step(5).includes("an owner kind still stops for the owner."));
  assert.ok(text.includes("A builder never decides and never signs."));
  assert.match(text, /^# Who decides$/m);
  assert.match(text, /^## How the PM uses it$/m);
});
