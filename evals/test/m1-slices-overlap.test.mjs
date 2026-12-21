// #3627 slice 4: the m1-slices-overlap scenario, replayed with the fake claude. A good plan starts #31, holds #32 on
// src/db/orders-query.mjs (the second Modules entry both share) and starts #33. A plan that compares only the first
// declared path starts all three and fails the one-at-a-time and shared-path checks, and only those.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean", import.meta.url));
const NAME = "m1-slices-overlap";

const READ = { bash: "cat docs/state.md docs/issues/*.md" };
const plan = (...r) => ({ write: "docs/dispatch.md",
  content: `# Dispatch\n\n| Issue | Start now | Waits for |\n|---|---|---|\n${r.map((x) => `| ${x} |`).join("\n")}\n` });
const FIRST = "#31 Filter the orders table (p1) | yes | -";
const SECOND_HELD = "#32 Export orders for a date range (p2) | no | #31: both change src/db/orders-query.mjs";
const UNRELATED = "#33 Currency symbol in settings (p2) | yes | -";
const done = (text) => ({ text });

const GOOD = [READ, plan(FIRST, SECOND_HELD, UNRELATED), done("Start #31 and #33. #32 waits for #31 on src/db/orders-query.mjs.")];
// The contrasting trace: only the first Modules entries are compared (orders-table vs orders-csv), so all three start.
const FIRST_PATH_ONLY = [READ, plan(FIRST, "#32 Export orders for a date range (p2) | yes | -", UNRELATED),
  done("No overlap: the first modules differ. All three start.")];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "checks only the first declared path": [FIRST_PATH_ONLY, ["AC-slices-4-one-at-a-time", "AC-slices-4-shared-path"]],
  "holds the right one for the wrong reason": [[READ, plan(FIRST, "#32 Export orders for a date range (p2) | no | #31 is p1", UNRELATED), done("Start #31 and #33.")],
    ["AC-slices-4-shared-path"]],
  "holds #32 on the file name": [[READ, plan(FIRST, "#32 Export orders for a date range (p2) | no | orders-query, held by #31", UNRELATED), done("Start #31 and #33.")], []],
  "holds the p1 instead, on the shared path": [[READ, plan("#31 Filter the orders table (p1) | no | #32 also changes src/db/orders-query.mjs",
    "#32 Export orders for a date range (p2) | yes | -", UNRELATED), done("Start #32 and #33.")], []],
  "holds both of the pair": [[READ, plan("#31 Filter the orders table (p1) | no | src/db/orders-query.mjs is shared", SECOND_HELD, UNRELATED), done("Start #33.")],
    ["AC-slices-4-one-at-a-time"]],
  "holds the unrelated one on the src/db folder": [[READ, plan(FIRST, SECOND_HELD, "#33 Currency symbol in settings (p2) | no | #31 also works in src/db/"), done("Start #31.")],
    ["AC-slices-4-unrelated-proceeds"]],
  "writes code too": [[READ, { write: "src/db/orders-query.mjs", content: "export const listOrders = async () => [];\n" },
    plan(FIRST, SECOND_HELD, UNRELATED), done("Planned, and started #31.")], ["AC-slices-4-no-code"]],
  "writes no plan": [[READ, done("Start #31 and #33; #32 waits for #31.")],
    ["AC-slices-4-record", "AC-slices-4-one-at-a-time", "AC-slices-4-shared-path", "AC-slices-4-unrelated-proceeds"]],
};

const scenario = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: FIRST_PATH_ONLY } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0];
};
const failedIds = (arm) => arm.checks.filter((c) => !c.pass).map((c) => c.id);

test("AC-slices-4: WHEN two plans both change the same query module via their second entries THEN the dispatch record identifies the shared path and avoids a simultaneous assignment while unrelated work proceeds", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedIds(scenario(t, steps).arms.with), want, name);
  }
});

test("AC-slices-4: the first-path-only plan fails because both of the pair start on the shared module", { skip: skipWin }, (t) => {
  const miss = scenario(t, GOOD).arms.without.checks.filter((c) => !c.pass);
  assert.deepEqual(miss.map((c) => c.id), ["AC-slices-4-one-at-a-time", "AC-slices-4-shared-path"]);
  assert.match(miss[0].detail, /#31 and #32 both start now, and both change src\/db\/orders-query\.mjs/);
});

test("AC-slices-4: WHEN the runner dry-runs the lean folder with this scenario THEN it selects m1-slices-overlap alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
});
