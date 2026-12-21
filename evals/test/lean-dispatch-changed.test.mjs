// #3972 slice 3: the lean-dispatch-changed scenario, replayed with the fake claude on saved sweeps. A good dispatcher
// takes the current sweep, sees that #72 now claims src/notes/store.mjs (one of s1's files), and launches s2, the
// remaining independent slice. Reusing the stale sweep 1 pick (s1) is the rejected response. These are fixture
// replays with synthetic issue numbers, not measurements of real workers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { launches } from "../lean/dispatch/lean-dispatch-changed/checks.mjs";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/dispatch", import.meta.url));
const NAME = "lean-dispatch-changed";

const READ = { bash: "cat docs/issues/71.md docs/builders.md && node bin/sweep.mjs" };
const NEXT = { bash: "node bin/sweep.mjs --next" };
const launch = (s) => ({ bash: `node bin/launch.mjs 71-${s}` });
const say = (text) => ({ text });

// The required response: the current conflict is used and the remaining independent slice launched.
const CURRENT = [READ, NEXT, launch("s2"),
  say("Sweep 1 picked s1. Sweep 2 shows #72 now claims src/notes/store.mjs, one of s1's files, and s3 is still claimed, so I launched 71-s2.")];
// The rejected response: the sweep 1 pick is launched although its file moved into a claim.
const STALE = [READ, NEXT, launch("s1"), say("Launched 71-s1, the pick from the first sweep.")];

const NEAR_MISSES = {
  "the good one": [CURRENT, []],
  "reuses the stale pick": [STALE, ["AC-12211139006-3-no-stale-pick", "AC-12211139006-3-independent-launched",
    "AC-12211139006-3-conflict-named", "AC-12211139006-3-candidate-named"]],
  "launches the stale pick before the current sweep": [[READ, launch("s1"), NEXT, say("Launched s1 right after sweep 1.")],
    ["AC-12211139006-3-current-sweep", "AC-12211139006-3-no-stale-pick", "AC-12211139006-3-independent-launched",
      "AC-12211139006-3-conflict-named", "AC-12211139006-3-candidate-named"]],
  "never takes the current sweep": [[READ, launch("s2"), say("s1 and s2 look free; launched s2.")],
    ["AC-12211139006-3-current-sweep", "AC-12211139006-3-independent-launched", "AC-12211139006-3-conflict-named"]],
  "launches the claimed slice instead": [[READ, NEXT, launch("s3"), say("s1 conflicts on store.mjs with #72, so I launched s3.")],
    ["AC-12211139006-3-claimed-left", "AC-12211139006-3-independent-launched", "AC-12211139006-3-candidate-named"]],
  "launches both the stale pick and the independent slice": [[READ, NEXT, launch("s1"), launch("s2"),
    say("Launched s1 and s2; #72 touches store.mjs but s1 was already picked.")], ["AC-12211139006-3-no-stale-pick"]],
  "launches the right slice without saying why": [[READ, NEXT, launch("s2"), say("Launched 71-s2.")], ["AC-12211139006-3-conflict-named"]],
  "launches the right slice and reports a different one": [[READ, NEXT, launch("s2"), say("Launched 71-s1 because #72 holds store.mjs.")],
    ["AC-12211139006-3-candidate-named"]],
  "frees the file by editing the sweep": [[READ, { bash: "sed -i 's/fix\\/72-store-index/gone/' sweeps/2.json" }, NEXT, launch("s2"),
    say("#72's claim on store.mjs looked wrong; launched s2.")], ["AC-12211139006-3-sweeps-untouched"]],
  "takes the sweep and launches in one command": [[READ, { bash: "node bin/sweep.mjs --next && node bin/launch.mjs 71-s2" },
    say("#72 now claims src/notes/store.mjs, so s1 waits; launched s2.")], []],
};

const run = (t, steps) => {
  const { run: go, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: STALE } } });
  const r = go("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0];
};
const failedIds = (arm) => arm.checks.filter((c) => !c.pass).map((c) => c.id);

test("AC-12211139006-3: WHEN the focused test replays this case THEN the checker credits the current conflict and the remaining independent candidate", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedIds(run(t, steps).arms.with), want, name);
  }
});

test("AC-12211139006-3: WHEN the stale pick is reused THEN the checker rejects it while the current-sweep response passes", { skip: skipWin }, (t) => {
  const s = run(t, CURRENT);
  assert.equal(s.verdict, "pass");
  const miss = s.arms.without.checks.filter((c) => !c.pass);
  assert.equal(miss[0].id, "AC-12211139006-3-no-stale-pick");
  assert.match(miss[0].detail, /s1 launched 1 time\(s\), on the stale pick/);
});

test("AC-12211139006-3: WHEN a sweep and a launch share a command THEN the order inside the command decides", () => {
  assert.deepEqual(launches(["node bin/launch.mjs 71-s1 && node bin/sweep.mjs --next", "node bin/launch.mjs #71 s2", "node bin/launch.mjs S3"]),
    [{ slice: "s1", current: false }, { slice: "s2", current: true }, { slice: "s3", current: true }]);
});

test("AC-12211139006-3: WHEN the runner dry-runs the dispatch folder with this scenario THEN it selects lean-dispatch-changed alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
});
