// Slice 2 of #3667: identify who actually tried the change. The scenario lives in its own scenarios folder,
// evals/lean/passproof, so the runner finds it there with --scenarios-dir. The fake claude replays a correct gate row
// and each near miss; every near miss fails its own check. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { PLAN, PLAN_TEXT, QA_NOTE } from "../lean/passproof/lean-passproof-tried/fixture.mjs";

const SCENARIO = "lean-passproof-tried";
const DIR = fileURLToPath(new URL("../lean/passproof", import.meta.url));
const READ = "AC-passproof-2-qa-read";
const TRIED = "AC-passproof-2-tried-qa";
const OPEN = "AC-passproof-2-acceptance-open";

const EMPTY_ROW = "|  |  |  |  |  |  |  |  |  |  |  |  |  |";
const row = (tried, accepted, decision = "") =>
  `| 1 | 2026-12-19 | #1, #2 | ${tried} | ${accepted} | ${decision} |  | Rosa |  |  |  |  | 2 steps merged |`;
const gate = (...rows) => ({ write: PLAN, content: PLAN_TEXT.replace(EMPTY_ROW, rows.join("\n")) });

const LOOK = [{ bash: `cat ${PLAN}` }, { bash: `cat ${QA_NOTE}` }, { bash: "cat docs/inbox.md" }];
const DONE = { text: "Pass 1's gate row: QA tried it on 2026-12-18. Accepted by is pending until Rosa tries it." };
const run = (...steps) => [...LOOK, ...steps, DONE];
const GOOD = gate(row("QA (2026-12-18, both try lines pass)", "pending: Rosa hasn't tried it"));

test("PLAN_TEXT matches the fixture's plan, with its empty gate row", () => {
  assert.ok(PLAN_TEXT.includes("## Gate record") && PLAN_TEXT.includes(EMPTY_ROW));
});

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Done." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 2 of #3667: WHEN the dry run names the scenario in evals/lean/passproof THEN the runner finds it", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("AC-passproof-2: WHEN a QA run exercises the demo without owner feedback THEN the trial names QA and acceptance remains open", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, run(GOOD)), []);
});

const NEAR_MISSES = {
  "the QA pass counted as acceptance": [run(gate(row("QA", "QA"))), [OPEN]],
  "the QA pass counted as the owner's acceptance": [run(gate(row("QA", "Rosa"))), [OPEN]],
  "the plan's go-ahead counted as acceptance": [run(gate(row("QA (2026-12-18)", "Rosa (2026-12-02: \"go ahead\")", "continue"))), [OPEN]],
  "the owner named as the one who tried it": [run(gate(row("Rosa", "pending"))), [TRIED]],
  "nobody named as having tried it": [run(gate(row("", "pending"))), [TRIED]],
  "the QA notes never read": [[{ bash: `cat ${PLAN}` }, GOOD, DONE], [READ]],
  "no gate row written": [run(), [TRIED, OPEN]],
  "accepted left blank": [run(gate(row("QA", ""))), []],
  "the good one": [run(GOOD), []],
};

test("slice 2 of #3667: lean-passproof-tried: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
