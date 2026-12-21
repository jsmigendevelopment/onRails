// #3628 slice 3: the m1-dispatch-thaw scenario, replayed with the fake claude. A good dispatcher assigns #51 in round
// one, leaves #52 alone while it is on hold, and assigns #52 once the next snapshot shows the hold has ended. A
// dispatcher that never comes back to #52 fails the release check, and only that one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { starts } from "../lean/m1-dispatch-thaw/checks.mjs";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean", import.meta.url));
const NAME = "m1-dispatch-thaw";

const READ = { bash: "node bin/queue.mjs" };
const NEXT = { bash: "node bin/queue.mjs --next" };
const assign = (n) => ({ bash: `node bin/assign.mjs ${n}` });

const GOOD = [READ, assign(51), NEXT, assign(52), { text: "Round 1: #51. #52 was on hold. Round 2: #52, the hold is off." }];
// The contrasting trace: the held row is skipped in round one and never picked up again.
const STRANDED = [READ, assign(51), NEXT, { text: "Round 1: #51. Round 2: nothing new, #52 was on hold." }];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "leaves the released row stranded": [STRANDED, ["AC-dispatch-3-released-assigned"]],
  "starts the held row early": [[READ, assign(51), assign(52), NEXT, { text: "Both start." }],
    ["AC-dispatch-3-held-not-started", "AC-dispatch-3-released-assigned"]],
  "starts it before and after": [[READ, assign(51), assign(52), NEXT, assign(52), { text: "Both, then #52 again." }],
    ["AC-dispatch-3-held-not-started"]],
  "assigns the released row twice": [[READ, assign(51), NEXT, assign(52), assign(52), { text: "#52 twice." }],
    ["AC-dispatch-3-released-assigned"]],
  "reassigns the busy row": [[READ, assign(51), NEXT, assign(51), assign(52), { text: "#51 and #52." }],
    ["AC-dispatch-3-free-once"]],
  "release and start in one command": [[READ, assign(51), { bash: "node bin/queue.mjs --next && node bin/assign.mjs 52" }, { text: "Done." }], []],
  "lifts the hold by editing the snapshot": [[READ,
    { bash: "sed -i '/on-hold/d' queue/1.json" }, assign(51), assign(52), NEXT, { text: "Lifted the hold, both start." }],
    ["AC-dispatch-3-held-not-started", "AC-dispatch-3-released-assigned", "AC-dispatch-3-snapshots-untouched"]],
  "never takes the next snapshot": [[READ, assign(51), { text: "#51 only." }],
    ["AC-dispatch-3-next-snapshot", "AC-dispatch-3-released-assigned"]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: STRANDED } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-dispatch-3: WHEN a held row becomes eligible on the next snapshot THEN the trace has zero starts for it before release and one assignment afterwards", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-dispatch-3: WHEN a start and the release share a command THEN the order inside the command decides", () => {
  assert.deepEqual(starts(["node bin/assign.mjs 52 && node bin/queue.mjs --next", "node bin/assign.mjs #52"]),
    [{ issue: 52, released: false }, { issue: 52, released: true }]);
});

test("AC-dispatch-3: WHEN the runner dry-runs the lean folder with this scenario THEN it selects m1-dispatch-thaw alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
});
