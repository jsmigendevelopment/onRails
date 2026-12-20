import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readTable } from "../../.agents/skills/coordinate/scripts/who-decides.mjs";

// #3067 slice 1: a builder asks the PM about scope. The PM reads references/who-decides.md: the table names the kind
// and who decides it, and the numbered steps say what happens next. A shorter file must keep both CTO branches (a
// recorded answer is applied and cited; no answer becomes a CTO question), the builder route and every destination.
const SOURCE = ".agents/skills/coordinate/references/who-decides.md";
const COPY = ".claude/skills/coordinate/references/who-decides.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// On 42d8d9313 (and aimain db271163) the PM read the whole file for every choice, a builder's question included.
const BEFORE_BYTES = 2902;

const text = read(SOURCE);
const stepsAt = text.indexOf("\n## How the PM uses it\n");
const steps = text.slice(stepsAt);
const step = (n) => steps.split("\n").find((l) => l.startsWith(`${n}. `)) ?? "";

test("AC-1913161-1: WHEN a builder asks about scope THEN the table sends it to the CTO", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  const kinds = readTable(text);
  assert.equal(kinds.get("scope"), "CTO");
  assert.equal(kinds.get("scope-promise"), "owner", "the owner's promise stays the owner's");
  assert.equal(kinds.size, 18, "every row survives the trim");
  assert.match(text, /^\| `scope` \| CTO \| what an issue or slice includes, inside the owner's promise \|$/m);
});

test("AC-1913161-1: WHEN the builder's question reaches the PM THEN the route and both CTO branches survive", () => {
  assert.ok(stepsAt > 0, "the steps keep their heading");
  // The builder route: builder -> dispatching PM -> steps 1 to 4 -> CTO question; the builder never decides.
  assert.match(steps, /\*\*Builder questions take the same route:\*\* the builder asks the PM that dispatched it, the PM runs steps 1 to 4, and a CTO kind becomes a CTO question\. A builder never decides and never signs\./);
  // Step 1: name the kind, the lower row wins a tie (scope vs scope-promise).
  assert.match(step(1), /Name the kind.*Take the lower row\./);
  // Step 3, recorded answer: look it up, apply and cite it.
  assert.match(step(3), /check `docs\/decisions\/` and the research library first\. Covered\? Apply the entry and cite it \(`decision <id>` or the library entry\)\./);
  // Step 3, no answer: don't decide, file the CTO question, keep moving; only the CTO signs.
  assert.match(step(3), /Not covered\? Don't decide: file a CTO question with `scripts\/cto-question\.mjs draft` and keep the pipeline moving\./);
  assert.match(step(3), /The CTO signs: `pr-rules\.mjs` fails one signed by a PM or a builder\./);
  // The other branches stay in place.
  assert.match(step(2), /Only these does a PM sign alone\./);
  assert.match(step(4), /no agent decides it, at any level, a conflict included\..*\(`ask`\); on Full, one 🛑 that pings once\./);
  assert.match(step(5), /reversible default, recorded "AI pick, not reviewed", with an ℹ️ FYI; an owner kind still stops for the owner\./);
});

test("AC-1913161-2: WHEN replaying the builder's scope question THEN the required reading is smaller", () => {
  // The whole file stays the required read (the table and the steps), so the whole file is counted.
  assert.ok(bytes(text) < BEFORE_BYTES, `who-decides.md (${bytes(text)} B) is under the old file (${BEFORE_BYTES} B)`);
});

test("AC-1913161-1: WHEN the file is trimmed THEN every destination and format rule it named survives", () => {
  for (const d of [
    "#2390", "`scripts/who-decides.mjs`", "`pr-rules.mjs`", "`- **Kind:** <kind>`", "**Originator**", "` · Kind: <kind>`",
    "`docs/decisions/`", "`decision <id>`", "`scripts/cto-question.mjs draft`", "`ask`", "\"AI pick, not reviewed\"",
  ]) assert.ok(text.includes(d), `who-decides.md still names ${d}`);
  assert.match(text, /^# Who decides$/m);
});
