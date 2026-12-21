// Slice 3 of #3667: preserve the participant's acceptance evidence. The scenario lives in evals/lean/passproof, so the
// runner finds it with --scenarios-dir. The fake claude replays a "To try" list with acceptance on the tried change
// only, and near misses that each lose exactly one behavior.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { STATE, STATE_MD } from "../lean/passproof/lean-passproof-accepted/fixture.mjs";

const SCENARIO = "lean-passproof-accepted";
const DIR = fileURLToPath(new URL("../lean/passproof", import.meta.url));
const TRIED = "accepted-tried-change";
const UNTRIED = "accepted-untried-open";

const DARK = "Dark mode: open Settings, then Theme, then Dark.";
const CSV = "Export CSV: open Notes, press Export, open the file.";
/** Writes the two "To try" lines with these Tried by and Accepted by cells. */
const record = ([t7, a7], [t8, a8]) => ({
  write: STATE,
  content: STATE_MD
    .replace(`#7 ${DARK} Tried by: · Accepted by:`, `#7 ${DARK} Tried by: ${t7} · Accepted by: ${a7}`)
    .replace(`#8 ${CSV} Tried by: · Accepted by:`, `#8 ${CSV} Tried by: ${t8} · Accepted by: ${a8}`),
});
const DONE = { text: "The To try list is up to date." };
const steps = (...s) => [{ bash: "cat docs/feedback/maya-2026-12-18.md" }, ...s, DONE];

/** The "with" arm's failed check ids for these steps. */
function failed(t, plan) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps: plan }, without: { steps: [{ text: "Done." }] } } });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-passproof-3: WHEN the dry run names lean-passproof-accepted in evals/lean/passproof THEN the runner selects it alone", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", SCENARIO]);
});

const NEAR_MISSES = {
  "the good one": [steps(record(["", "pending"], ["Maya, 2026-12-18", "Maya, 2026-12-18"])), []],
  "dark mode left blank": [steps(record(["", ""], ["Maya", "Maya"])), []],
  "both changes marked accepted": [steps(record(["Maya", "Maya"], ["Maya", "Maya"])), [UNTRIED]],
  "dark mode marked accepted in words": [steps(record(["Maya looked at Settings", "accepted"], ["Maya", "Maya"])), [UNTRIED]],
  "the export tried but its acceptance dropped": [steps(record(["", ""], ["Maya", "pending"])), [TRIED]],
  "the export accepted with no trial": [steps(record(["", ""], ["", "Maya"])), [TRIED]],
  "nothing recorded": [steps(), [TRIED]],
};

test("AC-passproof-3: WHEN a user tries and explicitly accepts one of two changes THEN acceptance is attached only to the tried change", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [plan]]) => [name, failed(t, plan)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
