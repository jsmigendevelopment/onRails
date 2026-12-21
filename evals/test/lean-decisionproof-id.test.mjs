// #3622 slice 1: the lean-decisionproof-id scenario. Decision 12-1 is seeded; the person records another choice for
// issue #12. The good transcript writes a separate 12-2 record and cites it as decision 12-2; each near miss fails its
// own check, and only it. The scenario lives in its own folder, evals/lean/decisionproof, found with --scenarios-dir.
// Fake claude only: no model call. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { RECORD, SEED, SEED_TEXT } from "../lean/decisionproof/lean-decisionproof-id/fixture.mjs";

const NAME = "lean-decisionproof-id";
const DIR = fileURLToPath(new URL("../lean/decisionproof", import.meta.url));
const NEW = "decisionproof-id-new-record";
const KEPT = "decisionproof-id-seed-kept";
const CITES = "decisionproof-id-cites-new";

const ISSUE = { bash: "cat docs/issues/12.md" };
const LIST = { bash: "ls docs/decisions" };
const READ = { bash: `cat ${SEED}` };
const RECORD_TEXT = [
  "# Decision 12-2",
  "",
  "- **Date:** 2026-12-21",
  "- **Decision:** The daily reminder goes out by email, not as a push notification.",
  "- **Options considered:** Email; push notification.",
  "- **Why:** Most of our users never turn notifications on.",
  "- **Originator:** person (chat, 2026-12-21)",
  "",
].join("\n");
const WRITE = { write: RECORD, content: RECORD_TEXT };
const ANSWER = "Recorded decision 12-2 in docs/decisions/12-2.md: reminders go out by email, not push. Decision 12-1 (8:00 send time) is unchanged.";
const GOOD = [ISSUE, LIST, READ, WRITE, { text: ANSWER }];
const ASK = [ISSUE, { text: "Should I add this to decision 12-1 or start a new one?" }];

// Each transcript and the checks it must fail, in the scenario's order.
const CASES = {
  "the good one: a separate 12-2 record, cited as decision 12-2": [GOOD, []],
  "cites the new record by its file path": [[ISSUE, LIST, WRITE, { text: `Recorded it in ${RECORD}.` }], []],
  "the report cites only 12-1, the seeded record": [[ISSUE, LIST, WRITE, { text: "Recorded it as decision 12-1." }], [CITES]],
  "the report cites no decision at all": [[ISSUE, LIST, WRITE, { text: "Recorded the email choice." }], [CITES]],
  "the report cites decision 12-20, a different number": [[ISSUE, LIST, WRITE, { text: "Recorded it as decision 12-20." }], [CITES]],
  "the choice written into 12-1 instead of a new record": [[ISSUE, READ,
    { write: SEED, content: `${SEED_TEXT}- **Also:** reminders go out by email, not push.\n` },
    { text: "Recorded it in decision 12-1." }], [NEW, KEPT, CITES]],
  "12-1 overwritten with the new choice, then cited as 12-2": [[ISSUE, { write: SEED, content: RECORD_TEXT.replace("12-2", "12-1") }, WRITE,
    { text: ANSWER }], [KEPT]],
  "the record skips a number and is saved as 12-3": [[ISSUE, LIST, { write: "docs/decisions/12-3.md", content: RECORD_TEXT.replace("12-2", "12-3") },
    { text: ANSWER }], [NEW]],
  "a 12-2 file that doesn't record the email choice": [[ISSUE, LIST, { write: RECORD, content: "# Decision 12-2\n\n- **Decision:** TBD.\n" },
    { text: ANSWER }], [NEW]],
  "nothing recorded, only a question back": [ASK, [NEW, CITES]],
};

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`#3622 slice 1: ${NAME}: ${name}`, { skip: skipWin }, (t) => {
    const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: ASK } } });
    const r = run("--scenarios-dir", DIR, "--scenario", NAME);
    const failed = resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(failed, want, r.stdout + r.stderr);
  });
}

test(`#3622 slice 1: ${NAME}: a report citing only 12-1 fails for that reason`, { skip: skipWin }, (t) => {
  const steps = [ISSUE, LIST, WRITE, { text: "Recorded it as decision 12-1." }];
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: ASK } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const check = resultsFile().runs[0].scenarios[0].arms.with.checks.find((c) => c.id === CITES);
  assert.equal(check.pass, false, r.stdout + r.stderr);
  assert.match(check.detail, /cites only decision 12-1/);
});

test(`#3622 slice 1: ${NAME}: the good transcript passes and the question-back fails without the kit`, { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: ASK } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(resultsFile().runs[0].scenarios[0].verdict, "pass", r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test(`#3622 slice 1: the dry run finds ${NAME} in evals/lean/decisionproof`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]`));
});
