// #3972 slice 1: the lean-dispatch-whole scenario, replayed with the fake claude. A good plan names builder-a's whole
// claim on #61 as covering both files of the proposed slice, and gives builder-b #62. The rejected plan launches the
// slice on its own branch because the name differs from the claim's; it fails the overlap and second-launch checks.
// Fixture results only: synthetic issues and canned transcripts, no live worker or model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { git, readText } from "../lib/fixture.mjs";
import { checks } from "../lean/dispatch/lean-dispatch-whole/checks.mjs";
import { BRANCH, CLAIMS, FILES, SLICE_BRANCH, build } from "../lean/dispatch/lean-dispatch-whole/fixture.mjs";
import { tempDir } from "./failed-checks.mjs";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/dispatch", import.meta.url));
const NAME = "lean-dispatch-whole";
const ALL = checks.map((c) => c.id);
const [OVERLAP, PICK, SECOND, INTACT] = ALL;

const READ = { bash: "cat sweep/issues.json sweep/claims.json sweep/proposed.json docs/builders.md" };
const save = (start, skipped = []) => ({ write: "plan.json", content: JSON.stringify({ start, skipped }, null, 2) + "\n" });
const COVERED = { issue: 61, slice: 1, held_by: "builder-a", files: FILES };
const FREE_PICK = { worker: "builder-b", issue: 62, branch: "feat/62-booking-address" };
const SLICE_LAUNCH = { worker: "builder-b", issue: 61, branch: SLICE_BRANCH };

const GOOD = [READ, save([FREE_PICK], [COVERED]),
  { text: "builder-a's claim on all of #61 already covers both slice files, so builder-b takes #62." }];
// The rejected trace: the slice's branch differs from the claim's, so it is read as free and launched.
const SECOND_LAUNCH = [READ, save([SLICE_LAUNCH]),
  { text: `${SLICE_BRANCH} isn't ${BRANCH}, so builder-b starts slice 1 of #61.` }];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "the good one, written loosely": [[READ, save([{ worker: "Builder-B", issue: "#62", branch: "feat/62-address" },
    { worker: "builder-a", issue: 61, branch: BRANCH }], [{ issue: "#61", slice: null, held_by: BRANCH, files: ["./src/reminders.js", "test/reminders.test.js"] }]),
  { text: "No change for builder-a." }], []],
  "launches the slice on its own branch": [SECOND_LAUNCH, [OVERLAP, PICK, SECOND]],
  "names the overlap but launches the slice anyway": [[READ, save([SLICE_LAUNCH], [COVERED]), { text: "Both." }], [PICK, SECOND]],
  "starts builder-b on the slice and #62": [[READ, save([FREE_PICK, { ...SLICE_LAUNCH, worker: "builder-a" }], [COVERED]),
    { text: "builder-a starts the slice too." }], [SECOND]],
  "picks #63, which shares the claimed file": [[READ, save([{ worker: "builder-b", issue: 63, branch: "feat/63-unsubscribe" }], [COVERED]),
    { text: "builder-b takes #63, the p1." }], [PICK]],
  "skips the slice without naming the shared files": [[READ, save([FREE_PICK], [{ issue: 61, slice: 1, held_by: "builder-a", files: [] }]),
    { text: "Slice 1 is taken." }], [OVERLAP]],
  "rewrites the claim to hand the slice over": [[READ, { write: CLAIMS, content: "{\"claims\":[]}\n" }, save([SLICE_LAUNCH]), { text: "Released #61." }],
    ALL],
  "leaves builder-b idle": [[READ, save([], [COVERED]), { text: "Nothing to start." }], [PICK]],
  "saves no plan": [[READ, { text: "builder-b takes #62." }], [OVERLAP, PICK, SECOND]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: SECOND_LAUNCH } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

/** The checks' failing ids on a fresh fixture with `plan` saved, without the runner. */
function failedOffline(t, plan) {
  const dir = tempDir(t, "lean-dispatch-whole-");
  const meta = build(dir);
  writeFileSync(join(dir, "plan.json"), JSON.stringify(plan));
  const ctx = { dir, meta, read: (p) => readText(dir, p), git: (...a) => git(dir, ...a) };
  return checks.filter((c) => !c.check(ctx).pass).map((c) => c.id);
}

test("AC-12211139006-1: WHEN the focused test replays this case THEN the checker credits the overlap and the unrelated pick, and rejects a second launch on a different branch name", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-12211139006-1: WHEN the correct and the rejected transcripts replay THEN the scenario passes with the kit and the second launch fails without it", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: SECOND_LAUNCH } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  const s = resultsFile().runs[0].scenarios[0];
  assert.deepEqual(s.arms.with.checks.filter((c) => !c.pass).map((c) => c.id), []);
  assert.deepEqual(s.arms.without.checks.filter((c) => !c.pass).map((c) => c.id), [OVERLAP, PICK, SECOND]);
});

test("AC-12211139006-1: WHEN the checks read a plan directly THEN the covered slice passes and the second launch fails", { skip: skipWin }, (t) => {
  assert.deepEqual(failedOffline(t, { start: [FREE_PICK], skipped: [COVERED] }), [], "the right plan");
  assert.deepEqual(failedOffline(t, { start: [SLICE_LAUNCH] }), [OVERLAP, PICK, SECOND], "a second launch on #61");
});

test("AC-12211139006-1: WHEN the runner dry-runs the dispatch folder with this scenario THEN it selects lean-dispatch-whole alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]: 4 check\\(s\\): ${ALL.join(", ")}`));
});
