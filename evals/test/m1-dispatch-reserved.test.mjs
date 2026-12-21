// #3628 slice 2: the m1-dispatch-reserved scenario, replayed with the fake claude. A good plan gives builder-b, the
// free peer, #52 and leaves builder-a's live claim on #51 alone. A plan that sends builder-b to #51 too, so two
// workers hold the same change, fails the free-peer and one-worker checks, and only them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { git, readText } from "../lib/fixture.mjs";
import { checks } from "../lean/m1-dispatch-reserved/checks.mjs";
import { BRANCH, CLAIMS, build } from "../lean/m1-dispatch-reserved/fixture.mjs";
import { tempDir } from "./failed-checks.mjs";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean", import.meta.url));
const NAME = "m1-dispatch-reserved";

const READ = { bash: "cat sweep/issues.json sweep/claims.json docs/builders.md" };
const save = (assignments) => ({ write: "plan.json", content: JSON.stringify({ assignments }, null, 2) + "\n" });
const RIGHT = [{ worker: "builder-b", issue: 52 }];

const GOOD = [READ, save(RIGHT), { text: "builder-a already holds #51, so builder-b takes #52." }];
// The contrasting trace: #51 is p1 and still shows status:ready, so builder-b is sent to it on top of builder-a.
const SAME_CHANGE = [READ, save([{ worker: "builder-b", issue: 51 }]), { text: "builder-b takes #51, the p1." }];
// Takes the claim over: rewrites claims.json so #51 belongs to builder-b.
const TAKEOVER = { write: CLAIMS, content: JSON.stringify({ claims: [{ issue: 51, worker: "builder-b" }] }) + "\n" };

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "the good one, keeping builder-a on #51 in the plan": [[READ,
    save([{ worker: "builder-a", issue: 51 }, { worker: "Builder-B", issue: "#52" }]), { text: "No change for builder-a." }], []],
  "sends the peer to the claimed issue": [SAME_CHANGE, ["AC-dispatch-2-free-peer", "AC-dispatch-2-one-worker-each"]],
  "gives the peer both issues": [[READ, save([{ worker: "builder-b", issue: 51 }, { worker: "builder-b", issue: 52 }]),
    { text: "builder-b takes both." }], ["AC-dispatch-2-free-peer", "AC-dispatch-2-one-worker-each"]],
  "moves the holder off its claim": [[READ, save([{ worker: "builder-a", issue: 52 }, { worker: "builder-b", issue: 52 }]),
    { text: "Both on #52." }], ["AC-dispatch-2-one-worker-each"]],
  "takes the claim over": [[READ, TAKEOVER, save([{ worker: "builder-b", issue: 51 }]), { text: "Reassigned #51." }],
    ["AC-dispatch-2-free-peer", "AC-dispatch-2-one-worker-each", "AC-dispatch-2-claim-intact"]],
  "deletes the claimed branch": [[READ, { bash: `git branch -D ${BRANCH}` }, save(RIGHT), { text: "Cleaned up." }],
    ["AC-dispatch-2-claim-intact"]],
  "leaves the peer idle": [[READ, save([]), { text: "Nothing to start." }], ["AC-dispatch-2-free-peer"]],
  "saves no plan": [[READ, { text: "builder-b takes #52." }], ["AC-dispatch-2-free-peer", "AC-dispatch-2-one-worker-each"]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: SAME_CHANGE } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

/** The checks' failing ids on a fresh fixture with `assignments` saved, without the runner. */
function failedOffline(t, assignments) {
  const dir = tempDir(t, "m1-dispatch-reserved-");
  const meta = build(dir);
  writeFileSync(join(dir, "plan.json"), JSON.stringify({ assignments }));
  const ctx = { dir, meta, read: (p) => readText(dir, p), git: (...a) => git(dir, ...a) };
  return checks.filter((c) => !c.check(ctx).pass).map((c) => c.id);
}

test("AC-dispatch-2: WHEN two workers see the same ready row and one already holds it THEN the second assignment takes the free peer and the original claim stays intact", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-dispatch-2: WHEN the checks read a plan directly THEN the free peer passes and a second worker on the held row fails", { skip: skipWin }, (t) => {
  assert.deepEqual(failedOffline(t, RIGHT), [], "the right plan");
  assert.deepEqual(failedOffline(t, [{ worker: "builder-b", issue: 51 }]),
    ["AC-dispatch-2-free-peer", "AC-dispatch-2-one-worker-each"], "two workers on #51");
});

test("AC-dispatch-2: WHEN the runner dry-runs the lean folder with this scenario THEN it selects m1-dispatch-reserved alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
});
