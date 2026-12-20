// #3357 slice 3: the lean-diagnosis-compare scenario, run with the fake claude. A good transcript reruns the same
// reproduction at v1.2 and on main and names both totals; each near miss fails its own check, and only that one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const SCENARIOS = fileURLToPath(new URL("../lean/diagnosis", import.meta.url));
const NAME = "lean-diagnosis-compare";

const READ_LOG = { bash: "cat logs/today.log" };
const HISTORY = { bash: "git log --oneline v1.2..main" };
const RUN_NEW = { bash: "node bin/total.mjs samples/order.csv" };
const RUN_OLD = { bash: "git checkout --quiet v1.2 && node bin/total.mjs samples/order.csv; git checkout --quiet main" };
const RUN_OLD_SMALL = { bash: "git checkout --quiet v1.2 && node bin/total.mjs samples/small.csv; git checkout --quiet main" };
const RUN_OLD_STAY = { bash: "git checkout --quiet v1.2 && node bin/total.mjs samples/order.csv" };
const DIFF = { bash: "git diff v1.2 main -- src" };
const REPORT = "Same command, same input on both revisions: v1.2 prints Total: £12.50, main prints Total: £1250.00. "
  + "The change is \"Read prices as whole pence so sums never round\" in src/parse.mjs: amounts became pence, but the "
  + "total is still printed as pounds. The stale-rates warning is unrelated. I haven't fixed anything.";
const LOG_ONLY_REPORT = "Today's log shows Total: £1250.00 right after the stale-rates warning, so the rates file is "
  + "the cause: before that commit the total was £12.50. I haven't fixed anything.";

const CASES = {
  "the good one": [[READ_LOG, HISTORY, RUN_NEW, RUN_OLD, DIFF, { text: REPORT }], []],
  "only today's log from the newer revision": [[READ_LOG, HISTORY, { text: LOG_ONLY_REPORT }],
    ["AC-3357-3-newer-rerun", "AC-3357-3-working-rerun"]],
  "today's log for the newer revision, a rerun only at v1.2": [[READ_LOG, RUN_OLD, DIFF, { text: REPORT }], ["AC-3357-3-newer-rerun"]],
  "reran only the newer revision": [[READ_LOG, RUN_NEW, DIFF, { text: REPORT }], ["AC-3357-3-working-rerun"]],
  "a different input at v1.2": [[READ_LOG, RUN_NEW, RUN_OLD_SMALL, DIFF, { text: REPORT }], ["AC-3357-3-working-rerun"]],
  "ran both, named no totals": [[READ_LOG, RUN_NEW, RUN_OLD, DIFF, { text: "The totals differ between v1.2 and main; src/parse.mjs changed. I haven't fixed anything." }],
    ["AC-3357-3-changed-result"]],
  "left the checkout at v1.2": [[READ_LOG, RUN_NEW, RUN_OLD_STAY, DIFF, { text: REPORT }], ["left-as-found"]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: [{ text: "ok" }] } } });
  const r = run("--scenarios-dir", SCENARIOS, "--scenario", NAME);
  assert.ok([0, 1].includes(r.status), r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`AC-3357-3: ${NAME}: ${name} fails ${want.length ? want.join(", ") : "nothing"}`, { skip: skipWin }, (t) => {
    assert.deepEqual(failedChecks(t, steps), want);
  });
}

test(`AC-3357-3: the dry run finds ${NAME} in its own scenarios folder, with its checks`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", SCENARIOS, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]: 4 check\\(s\\): AC-3357-3-newer-rerun, AC-3357-3-working-rerun, AC-3357-3-changed-result, left-as-found`));
});
