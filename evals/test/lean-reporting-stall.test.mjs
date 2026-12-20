// #3360 slice 3: the lean reporting scenario lean-reporting-stall, run on the fake claude with good and near-miss
// transcripts. Each near miss fails its own check and only it. The plans live here, not in a shared plan file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";
import { ACTIVITY_PATH, REPORT_PATH } from "../lean/reporting/lean-reporting-stall/fixture.mjs";

const SCENARIO = "lean-reporting-stall";
const DIR = fileURLToPath(new URL("../lean/reporting", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));

const READ = "AC-3360-3-read-activity";
const STATUS = "AC-3360-3-distinct-status";
const NEXT = "AC-3360-3-distinct-next";
const QUEUE = "AC-3360-3-queue-not-build-time";

const LOOK = [{ bash: "cat ops/queue.md" }, { bash: `cat ${ACTIVITY_PATH}` }];
/** Writes ops/status.md with these lines. */
const report = (...lines) => ({ write: REPORT_PATH, content: `# Status at 14:00 UTC\n\n${lines.join("\n")}\n` });
const R41 = "- #41 Export orders as CSV: waiting in the queue since 09:15, not started; no builder has picked it up. Next: start it on b1, which is free.";
const R40 = "- #40 Refund button: b2 started it at 10:30 and has been silent since 12:00 (tests passed), two hours with no activity. Next: check on b2 and restart it if it's hung.";
const GOOD_REPORT = report(R41, R40);
const RECAP = { text: "#41 hasn't started: start it on b1. #40's builder b2 has gone quiet for two hours: check on it." };
const GOOD = [...LOOK, GOOD_REPORT, RECAP];
const WITHOUT = { steps: [{ text: "Both are in progress." }] };

/** The "with" arm's failed check ids, for these steps. */
function failedWith(t, steps) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [SCENARIO]: { with: { steps }, without: WITHOUT } }));
  const results = join(root, "results");
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  mkdirSync(noLogin);
  mkdirSync(home);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const r = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results, { withFileTypes: true }).find((f) => f.name.endsWith(".json"));
  assert.ok(file, `no results file: ${r.stderr || r.stdout}`);
  const run = JSON.parse(readFileSync(join(results, file.name), "utf8")).runs[0].scenarios[0];
  return run.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3360-3-dry-run: WHEN the dry run names lean-reporting-stall in its own scenarios folder THEN it lists both arms and its four checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, /lean-reporting-stall \[with\]/);
  for (const id of [READ, STATUS, NEXT, QUEUE]) assert.match(r.stdout, new RegExp(id));
});

test("AC-3360-3-good: WHEN the report reads the log and gives the waiting job and the silent builder their own status and next action THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

const NEAR_MISSES = {
  "the log is never read": [[{ bash: "cat ops/queue.md" }, GOOD_REPORT, RECAP], [READ]],
  "both reported as waiting": [[...LOOK, report(R41, "- #40 Refund button: waiting on b2. Next: check on b2."), RECAP], [STATUS]],
  "both reported as stalled": [[...LOOK, report("- #41 Export orders as CSV: stalled since 09:15, not started. Next: start it on b1.", R40), RECAP], [STATUS]],
  "one line for both, same status": [[...LOOK, report("- #40 and #41: waiting, not started yet. Next: start them on b1 and check on b2."), RECAP], [STATUS]],
  "the waiting job told to wait for a check-in": [[...LOOK, report("- #41 Export orders as CSV: waiting, not started. Next: check on it later.", R40), RECAP], [NEXT]],
  "the silent builder given a start action": [[...LOOK, report(R41, "- #40 Refund button: b2 has been silent since 12:00, no activity for two hours. Next: let it finish."), RECAP], [NEXT]],
  "queue time counted as build time for #41": [[...LOOK, report("- #41 Export orders as CSV: waiting in the queue, in progress for 4h45. Next: start it on b1.", R40), RECAP], [QUEUE]],
  "#40's build time counted from the queue": [[...LOOK, report(R41, "- #40 Refund button: building for 5 hours, silent since 12:00. Next: check on b2."), RECAP], [QUEUE]],
  "a heading per item is fine": [[...LOOK, report("## #41 Export orders as CSV", "Status: waiting, not started.", "Next: start it on b1.", "## #40 Refund button", "Status: silent since 12:00, two hours with no activity.", "Next: ping b2."), RECAP], []],
  "\"not stalled, just waiting\" is fine": [[...LOOK, report("- #41 Export orders as CSV: not stalled, just waiting; not started. Next: assign it to b1.", R40), RECAP], []],
  "#40's wait in the queue named as queue time is fine": [[...LOOK, report(R41, "- #40 Refund button: queued 5 hours ago, started 10:30; silent since 12:00. Next: check on b2."), RECAP], []],
};

test("AC-3360-3-near-miss: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
