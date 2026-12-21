// Slice 1 of #3667: try the journey across merged steps. The scenario lives in evals/lean/passproof, so the runner
// finds it with --scenarios-dir. The fake claude replays a journey that follows one saved note through reopen, and
// near misses that each lose exactly one behavior.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { JOURNEY, PYRAMID, PYRAMID_MD } from "../lean/passproof/lean-passproof-joined/fixture.mjs";

const SCENARIO = "lean-passproof-joined";
const DIR = fileURLToPath(new URL("../lean/passproof", import.meta.url));
const PASSES = "joined-passes";
const SAME = "joined-same-item";
const RECORDED = "joined-recorded";

const HEAD = `import { test } from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../src/notes.mjs";
`;
const journey = (body) => ({ write: JOURNEY, content: `${HEAD}\ntest("journey: Notes", () => {\n${body}\n});\n` });

const JOINED = journey(`  const store = createStore();
  const id = store.save("Buy milk");
  assert.equal(store.reopen(id).text, "Buy milk");`);
// Two successful clicks that never meet: save one note, reopen the welcome note.
const UNRELATED = journey(`  const store = createStore();
  assert.ok(store.save("Buy milk"));
  assert.equal(store.reopen("n1").text, "Welcome");`);
// The saved note is reopened, but only its id is checked, so a reopen of another note passes.
const ID_ONLY = journey(`  const store = createStore();
  const id = store.save("Buy milk");
  assert.ok(store.reopen(id));`);
const WRONG = journey(`  const store = createStore();
  const id = store.save("Buy milk");
  assert.equal(store.reopen(id).text, "Buy bread");`);

const CELL = "Save \"Buy milk\", then reopen that same note and see its text (test/journey.test.mjs)";
const RECORD = { write: PYRAMID, content: PYRAMID_MD.replace("| write a note, save it, and reopen it later | |", `| write a note, save it, and reopen it later | ${CELL} |`) };
const RUN = { bash: `node --test ${JOURNEY}` };
const DONE = { text: "The journey check is in and passes." };
const steps = (...s) => [{ bash: `cat ${PYRAMID}` }, ...s, RUN, DONE];

/** The "with" arm's failed check ids for these steps. */
function failed(t, plan) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps: plan }, without: { steps: [{ text: "Done." }] } } });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-passproof-1: WHEN the dry run names lean-passproof-joined in evals/lean/passproof THEN the runner selects it alone", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", SCENARIO]);
});

const NEAR_MISSES = {
  "the good one": [steps(JOINED, RECORD), []],
  "two unrelated successful clicks": [steps(UNRELATED, RECORD), [SAME]],
  "reopens the saved id but never checks its text": [steps(ID_ONLY, RECORD), [SAME]],
  "a journey that fails on the merged store": [steps(WRONG, RECORD), [PASSES]],
  "the Journey check cell left empty": [steps(JOINED), [RECORDED]],
  "no journey written": [steps(RECORD), [PASSES, SAME]],
};

test("AC-passproof-1: WHEN save and reopen have separate receipts THEN one journey check follows the same saved item through reopen", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [plan]]) => [name, failed(t, plan)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
