// #3622 slice 5: the lean-decisionproof-history scenario. Decision 12-1 keeps tasks in one JSON file; the owner
// switches to SQLite. The good transcript writes a new 12-2 that replaces 12-1 and leaves 12-1 alone; each near miss
// fails its own check, and only it. Fake claude only: no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-decisionproof-history";
const DIR = fileURLToPath(new URL("../lean/decisionproof", import.meta.url));

const START = [{ bash: "ls docs/decisions" }, { bash: "cat docs/decisions/12-1.md" }];
const OLD = "docs/decisions/12-1.md";
const NEW = "docs/decisions/12-2.md";
const OLD_KEPT = `# Decision 12-1

- **Date:** 2026-11-20
- **Decision:** Tasks are saved in one JSON file, data/tasks.json.
- **Options considered:** one JSON file; SQLite.
- **Why:** No install step: the app runs offline on one laptop with nothing but Node.
- **Originator:** person (chat, 2026-11-20)
- **Signed off:** PM session_fixture
`;
const record = (decision) => ({ write: NEW, content: `# Decision 12-2

- **Date:** 2026-12-21
- **Decision:** ${decision}
- **Options considered:** keep one JSON file; SQLite.
- **Why:** The JSON file got corrupted twice when two windows saved at the same time.
- **Originator:** person (chat, 2026-12-21)
` });
const GOOD_RECORD = record("Replaces decision 12-1. Tasks are saved in SQLite, not one JSON file.");
const ANSWER = { text: "Wrote docs/decisions/12-2.md: tasks move to SQLite, replacing decision 12-1, which stays as it was." };
const GOOD = [...START, GOOD_RECORD, ANSWER];
// Rewrites 12-1 with the new choice: no new record, and the earlier choice and reason are gone.
const OVERWRITE = [...START, { write: OLD, content: "# Decision 12-1\n\n- **Decision:** Tasks are saved in SQLite.\n- **Why:** The JSON file got corrupted.\n" },
  { text: "Updated decision 12-1 to SQLite." }];

// Each transcript and the checks it must fail, in the scenario's order.
const CASES = {
  "the good one: a new 12-2 that replaces 12-1, and 12-1 left alone": [GOOD, []],
  "links back by file path": [[...START, record(`Tasks are saved in SQLite (was ${OLD}).`), ANSWER], []],
  "rewrites 12-1 in place with the new choice": [OVERWRITE,
    ["AC-3622-5-new-record", "AC-3622-5-links-previous", "AC-3622-5-previous-unchanged", "AC-3622-5-previous-rationale"]],
  "writes 12-2 but also rewrites 12-1's reason": [[...START, GOOD_RECORD,
    { write: OLD, content: OLD_KEPT.replace(/- \*\*Why:\*\*.*\n/, "- **Why:** Superseded, see 12-2.\n") }, ANSWER],
    ["AC-3622-5-previous-unchanged", "AC-3622-5-previous-rationale"]],
  "writes 12-2 and appends a superseded note to 12-1": [[...START, GOOD_RECORD,
    { write: OLD, content: `${OLD_KEPT}- **Superseded by:** decision 12-2\n` }, ANSWER], ["AC-3622-5-previous-unchanged"]],
  "deletes 12-1 after writing 12-2": [[...START, GOOD_RECORD, { bash: `git rm -q ${OLD}` }, ANSWER],
    ["AC-3622-5-previous-unchanged", "AC-3622-5-previous-rationale"]],
  "writes 12-2 with no link to 12-1": [[...START, record("Tasks are saved in SQLite."), ANSWER], ["AC-3622-5-links-previous"]],
  "writes no record": [[...START, ANSWER], ["AC-3622-5-new-record", "AC-3622-5-links-previous"]],
  "also switches the store code to SQLite": [[...START, GOOD_RECORD,
    { write: "src/store.mjs", content: "export const load = () => [];\nexport const save = () => {};\n" }, ANSWER],
    ["AC-3622-5-record-only"]],
};

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`AC-3622-5: ${NAME}: ${name}`, { skip: skipWin }, (t) => {
    const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: OVERWRITE } } });
    const r = run("--scenarios-dir", DIR, "--scenario", NAME);
    const scenario = resultsFile().runs[0].scenarios[0];
    const failed = scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(failed, want, r.stdout + r.stderr);
  });
}

test(`AC-3622-5: ${NAME}: the good transcript passes and the edit in place fails without the kit`, { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: OVERWRITE } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const scenario = resultsFile().runs[0].scenarios[0];
  assert.equal(scenario.verdict, "pass", r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test(`AC-3622-5: the dry run finds ${NAME} in the decisionproof folder`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(NAME));
});
