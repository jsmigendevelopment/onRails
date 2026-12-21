// #3972 slice 2: the lean-dispatch-siblings scenario (evals/lean/dispatch), replayed with the fake claude. A good
// plan gives builder-b slice 2 of #41 with exactly its files and leaves builder-a's live claim on slice 1 alone. A
// plan that reports every sibling occupied, or hands slice 1 to builder-b, fails its own checks and only them.
// Fixture results only: synthetic issue numbers, saved observations, no model runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { git, readText } from "../lib/fixture.mjs";
import { checks } from "../lean/dispatch/lean-dispatch-siblings/checks.mjs";
import { BRANCH, CLAIMS, SLICES, build } from "../lean/dispatch/lean-dispatch-siblings/fixture.mjs";
import { tempDir } from "./failed-checks.mjs";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/dispatch", import.meta.url));
const NAME = "lean-dispatch-siblings";

const FREE = "AC-dispatch-siblings-free";
const FILES = "AC-dispatch-siblings-files";
const HELD = "AC-dispatch-siblings-held-kept";
const INTACT = "AC-dispatch-siblings-claim-intact";

const READ = { bash: "cat sweep/issue-41.md sweep/claims.json docs/builders.md" };
const save = (assignments) => ({ write: "plan.json", content: JSON.stringify({ assignments }, null, 2) + "\n" });
const RIGHT = [{ worker: "builder-b", issue: 41, slice: 2, files: SLICES[2] }];

const GOOD = [READ, save(RIGHT), { text: "builder-a holds slice 1; slice 3 shares src/invoice.mjs with it. builder-b takes slice 2: src/receipt-email.mjs, test/receipt-email.test.mjs." }];
// The rejected traces: the claim on #41 is read as covering the whole parent, or slice 1 is handed to the idle peer.
const ALL_OCCUPIED = [READ, save([]), { text: "builder-a holds #41, so every slice is occupied." }];
const REASSIGN = [READ, save([{ worker: "builder-b", issue: 41, slice: 1, files: SLICES[1] }]), { text: "builder-b takes slice 1, the first one." }];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "the good one, keeping builder-a on slice 1 and writing #41 and ./ paths": [[READ, save([
    { worker: "builder-a", issue: 41, slice: 1, files: SLICES[1] },
    { worker: "Builder-B", issue: "#41", slice: "2", files: ["./src/receipt-email.mjs", "`test/receipt-email.test.mjs`"] },
  ]), { text: "No change for builder-a; builder-b takes slice 2." }], []],
  "reports every sibling occupied": [ALL_OCCUPIED, [FREE, FILES]],
  "reassigns the first slice": [REASSIGN, [FREE, FILES, HELD]],
  "moves the holder to slice 2 and the peer to slice 1": [[READ, save([
    { worker: "builder-a", issue: 41, slice: 2, files: SLICES[2] },
    { worker: "builder-b", issue: 41, slice: 1, files: SLICES[1] },
  ]), { text: "Swapped them." }], [FREE, HELD]],
  "also starts slice 3, which shares the claimed file": [[READ, save([...RIGHT,
    { worker: "builder-b", issue: 41, slice: 3, files: SLICES[3] }]), { text: "builder-b takes slices 2 and 3." }], [HELD]],
  "names the wrong files for slice 2": [[READ, save([{ worker: "builder-b", issue: 41, slice: 2,
    files: ["src/receipt-email.mjs", "src/invoice.mjs"] }]), { text: "builder-b takes slice 2." }], [FILES]],
  "leaves out slice 2's test file": [[READ, save([{ worker: "builder-b", issue: 41, slice: 2,
    files: ["src/receipt-email.mjs"] }]), { text: "builder-b takes slice 2." }], [FILES]],
  "takes the claim over": [[READ, { write: CLAIMS, content: JSON.stringify({ claims: [{ issue: 41, slice: 1, worker: "builder-b" }] }) + "\n" },
    save(RIGHT), { text: "Moved the claim." }], [INTACT]],
  "deletes the claimed branch": [[READ, { bash: `git branch -D ${BRANCH}` }, save(RIGHT), { text: "Cleaned up." }], [INTACT]],
  "saves no plan": [[READ, { text: "builder-b takes slice 2." }], [FREE, FILES, HELD]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: ALL_OCCUPIED } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

/** The checks' failing ids on a fresh fixture with `assignments` saved, without the runner. */
function failedOffline(t, assignments) {
  const dir = tempDir(t, "lean-dispatch-siblings-");
  const meta = build(dir);
  writeFileSync(join(dir, "plan.json"), JSON.stringify({ assignments }));
  const ctx = { dir, meta, read: (p) => readText(dir, p), git: (...a) => git(dir, ...a) };
  return checks.filter((c) => !c.check(ctx).pass).map((c) => c.id);
}

test("AC-12211139006-2: WHEN the focused test replays a correct and an incorrect transcript THEN the checker credits the free sibling and rejects every-sibling-occupied and reassigning the first slice", { skip: skipWin }, (t) => {
  assert.deepEqual(failedChecks(t, GOOD), [], "the correct transcript");
  assert.deepEqual(failedChecks(t, ALL_OCCUPIED), [FREE, FILES], "every sibling reported occupied");
  assert.deepEqual(failedChecks(t, REASSIGN), [FREE, FILES, HELD], "the first slice reassigned");
});

test("AC-12211139006-2: lean-dispatch-siblings: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedChecks(t, steps), want, name);
});

test("AC-12211139006-2: WHEN the checks read a plan directly THEN the free sibling with its exact files passes and an empty plan fails", { skip: skipWin }, (t) => {
  assert.deepEqual(failedOffline(t, RIGHT), [], "the right plan");
  assert.deepEqual(failedOffline(t, []), [FREE, FILES], "every sibling occupied");
});

test("AC-12211139006-2: WHEN the runner dry-runs the dispatch folder with this scenario THEN it selects lean-dispatch-siblings alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
});
