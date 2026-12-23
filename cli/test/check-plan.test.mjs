// Tests for the pyramid skill's plan checker: a thin plan passes; an empty plan, a plan cut by layer,
// a step nobody can try and a step that is too big fail; a plan that may only list slices gets a warning (#2409).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildingPass, buildingPasses, checkPlan, readSlices, readSteps } from "../../.agents/skills/pyramid/scripts/check-plan.mjs";
import { mustError, mustPass, mustWarn } from "./check-plan-cases.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/pyramid/scripts/check-plan.mjs", import.meta.url));
const TEMPLATE = fileURLToPath(new URL("../../.agents/skills/idea/templates/pyramid.md", import.meta.url));

const HEAD = `# Tracer-bullet pyramid

## Slices

| Slice | Role | What a person can do after pass 1 | Journey check |
|---|---|---|---|
| Shared list | core | Add and tick off items with a flatmate | Add milk, tick it off, sign out and back in: it is still ticked |
| Sign-in | support | Sign in and out | Sign in, open /list, sign out: /list sends you to sign in |
| Cost split | support | See who owes what | Enter two spends: each flatmate's share adds up to the total |

## Must-haves

| ID | Must-have | Covered by |
|---|---|---|
| M1 | Two flatmates share one list | pass 1 |
| M2 | Each sees who owes what | pass 1 |
| M3 | Spends are kept past a year | pass 2 |

## Outline: every pass

| Pass | Milestone | Outcome | First issue | Slices | What "better" means, per slice | Status |
|---|---|---|---|---|---|---|
| 1 Works | Share a list | When this is done, Jay can open a list | Tracer bullet: Open a list | all | thin and working | building |
| 2 Real | Restore an item | When this is done, Jay can undo a tick | Tracer bullet: Undo one tick | core + supports | the core deep | outline |

## Current pass: steps

| # | Step | Slice | Try it | Size | Lines | After |
|---|---|---|---|---|---|---|
`;

const THIN = [
  "| 1 | The skeleton | slice 0 | Open the test URL: the home page loads | 5 · sets up the app, CI and the test deploy | |",
  "| 2 | Tracer bullet: Sign in | Sign-in | Click Sign in, use the test user: your name shows in the header | 3 | 1 |",
  "| 3 | See the list | Shared list | Open /list: the seeded items show, newest first | 4 | 1 |",
  "| 4 | Add an item | Shared list | Type \"milk\" and press Enter: it shows at the top | 3 | 3 |",
  "| 5 | Tick an item off | Shared list | Click the box next to \"milk\": it is struck through | 2 | 3 |",
  "| 6 | Sign out | Sign-in | Click Sign out: /list sends you to the sign-in page | 2 | 2 |",
  "| 7 | Enter a spend | Cost split | Open /split, type 12.50 and save: it shows in the month's list | 4 | 2 |",
  "| 8 | See who owes what | Cost split | Open /split with two spends: each flatmate's share shows | 3 | 7 |",
];
// The rows here have no Lines cell: each gets one under 1,000 before its After cell. plan-lines.test.mjs tests the cell (#376).
const withLines = (row) => (row.split("|").length === 8 ? row.replace(/\|([^|]*)\|$/, "| about 200 lines |$1|") : row);
const plan = (rows = THIN) => `${HEAD}${rows.map(withLines).join("\n")}\n\n## Gate record\n`;
const errors = (rows, opts) => checkPlan(plan(rows), opts).errors.join("\n");
const swap = (n, row) => THIN.map((r, i) => (i === n ? row : r));

test("a thin plan passes, and the numbers describe it", () => {
  const r = checkPlan(plan());
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
  const mustHaves = { total: 3, covered: 3, deferred: [], uncovered: [] };
  assert.deepEqual(r.stats, { steps: 8, slices: 3, perSlice: 2.3, medianSize: 3, maxSize: 5, aboveThin: 0, longestChain: 4, canStartNow: 1, mustHaves }); // the chain 1, 2, 7, 8
});

test("the parts are read from the tables", () => {
  const steps = readSteps(plan());
  assert.equal(steps.length, 8);
  assert.deepEqual({ id: steps[0].id, size: steps[0].size, reason: steps[0].reason }, { id: "1", size: 5, reason: "sets up the app, CI and the test deploy" });
  assert.deepEqual(steps[3].after, ["3"]);
  assert.deepEqual(readSlices(plan()), ["Shared list", "Sign-in", "Cost split"]);
  assert.equal(buildingPass(plan()), 1);
  assert.equal(readSteps("# Plan\n\nPhase 1: database. Phase 2: API.\n"), null);
});

test("a plan with no steps table fails", () => {
  assert.match(checkPlan("# Plan\n\n1. Build the backend\n2. Build the frontend\n").errors.join("\n"), /no steps table/);
});

test("a plan cut by layer fails on every layer step", () => {
  const layers = [
    "| 1 | Set up the database schema | Shared list | The migration runs | 5 | |",
    "| 2 | Build the API endpoints | Shared list | curl /api/v1/items returns 200 | 5 | 1 |",
    "| 3 | Build the UI | Shared list | Open /list and see the items you added | 5 | 2 |",
  ];
  const e = errors(layers);
  assert.match(e, /step 1 .*"Set up the database schema" is a layer, not a step/);
  assert.match(e, /step 2 .*"Build the API endpoints" is a layer/);
  assert.match(e, /step 3 .*"Build the UI" is a layer/);
  assert.match(e, /step 1 .*developer's check \("The migration runs"\)/);
  assert.match(e, /step 2 .*developer's check/);
  assert.match(e, /size 5 is above 4 with no reason/);
});

const named = (name) => checkPlan(plan(swap(3, `| 4 | ${name} | Shared list | Type "milk" and press Enter: it shows at the top | 3 | 3 |`)));
const tried = (tryIt) => checkPlan(plan(swap(4, `| 5 | Tick an item off | Shared list | ${tryIt} | 2 | 3 |`)));
const show = (r) => [...r.errors, ...r.warnings].join("\n");

test("the case table: clear layer names and developer checks are errors", () => {
  for (const name of mustError.names) assert.match(named(name).errors.join("\n"), /step 4 .*is a layer/, name);
  for (const tryIt of mustError.tryLines) assert.match(tried(tryIt).errors.join("\n"), /step 5 .*developer's check/, tryIt);
});

test("the case table: fuzzy names and try lines are warnings, never errors", () => {
  for (const name of mustWarn.names) {
    const r = named(name);
    assert.deepEqual(r.errors, [], name);
    assert.match(r.warnings.join("\n"), /step 4 .*may be a layer/, name);
  }
  for (const tryIt of mustWarn.tryLines) {
    const r = tried(tryIt);
    assert.deepEqual(r.errors, [], tryIt);
    assert.match(r.warnings.join("\n"), /step 5 .*may be a developer's check/, tryIt);
  }
});

test("the case table: real user steps get no error and no warning", () => {
  for (const name of mustPass.names) assert.equal(show(named(name)), "", name);
  for (const tryIt of mustPass.tryLines) assert.equal(show(tried(tryIt)), "", tryIt);
});

test("a step nobody can try fails", () => {
  assert.match(errors(swap(4, "| 5 | Tick an item off | Shared list | | 2 | 3 |")), /step 5 .*has no try line/);
  assert.match(errors(swap(4, "| 5 | Tick an item off | Shared list | n/a | 2 | 3 |")), /step 5 .*has no try line/);
  assert.match(errors(swap(4, "| 5 | Tick an item off | Shared list | All the unit tests pass in CI | 2 | 3 |")), /step 5 .*developer's check/);
  assert.match(errors(swap(4, "| 5 | Tick an item off | Shared list | Nothing visible yet, the row is in the database | 2 | 3 |")), /step 5 .*developer's check/);
});

test("size: above 4 needs a reason, above 7 is split, and at most one step in three is big", () => {
  assert.match(errors(swap(2, "| 3 | See the list | Shared list | Open /list: the seeded items show | 6 | 1 |")), /step 3 .*size 6 is above 4 with no reason/);
  assert.equal(errors(swap(2, "| 3 | See the list | Shared list | Open /list: the seeded items show | 6 · the first table, its service and its screen | 1 |")), "");
  assert.match(errors(swap(2, "| 3 | See the list | Shared list | Open /list: the seeded items show | 8 · a lot | 1 |")), /step 3 .*size 8 is above 7: split it/);
  assert.match(errors(swap(2, "| 3 | See the list | Shared list | Open /list: the seeded items show | big | 1 |")), /step 3 .*Size must be a number/);
  const big = THIN.map((r, i) => (i >= 1 && i < 4 ? r.replace(/\| \d( · [^|]*)? \| (\d*) \|$/, "| 5 · can't be cut | $2 |") : r));
  assert.match(errors(big), /3 of 7 steps after slice 0 are above size 4/);
});

test("slice 0 counts toward neither the step count nor the big share, and a big step always needs a reason", () => {
  const rows = [...THIN.slice(0, 7), "| 9 | Undo a tick | Shared list | Click Undo after a tick: the item is back | 2 | 5 |", THIN[7]]
    .map((r, i) => (i === 0 ? r.replace("| 5 · sets up the app, CI and the test deploy |", "| 2 |") : r))
    .map((r, i) => ([2, 3, 6].includes(i) ? r.replace(/\| \d \| (\d*) \|$/, "| 6 · can't be cut | $1 |") : r));
  assert.match(errors(rows), /3 of 8 steps after slice 0 are above size 4/);
  assert.match(errors(swap(0, "| 1 | The skeleton | slice 0 | Open the test URL: the home page loads | 6 | |")), /step 1 .*size 6 is above 4 with no reason/);
});

test("an empty plan fails: no slices, or no steps in the current pass", () => {
  assert.match(errors([]), /the current pass has no steps/);
  const noSlices = plan().replace(/## Slices[\s\S]*?## Outline/, "## Outline");
  assert.match(checkPlan(noSlices).errors.join("\n"), /no slices/);
});

test("any pass needs a step for every slice it covers, not only pass 1", () => {
  const pass2 = (slices) => plan(THIN.slice(0, 6)).replace("| thin and working | building |", "| thin and working | done |")
    .replace("| core + supports | the core deep | outline |", `| ${slices} | the core deep | building |`);
  assert.match(checkPlan(pass2("core + Cost split")).errors.join("\n"), /pass 2 has no step for the slice "Cost split"/);
  assert.match(checkPlan(pass2("all")).errors.join("\n"), /pass 2 has no step for the slice "Cost split"/);
  assert.match(checkPlan(pass2("core + supports")).errors.join("\n"), /pass 2 has no step for the slice "Cost split"/);
  assert.deepEqual(checkPlan(pass2("core + Sign-in")).errors, []);
  assert.deepEqual(checkPlan(pass2("core + key supports")).errors, []);
});

test("AC-3209-1: two outline rows marked building fail and name both passes, in either row order", () => {
  const PASS1 = "| 1 Works | Share a list | When this is done, Jay can open a list | Tracer bullet: Open a list | all | thin and working | building |";
  const PASS2 = "| 2 Real | Restore an item | When this is done, Jay can undo a tick | Tracer bullet: Undo one tick | core + supports | the core deep | outline |";
  const outline = (...rows) => plan().replace(`${PASS1}\n${PASS2}`, rows.join("\n"));
  const both = PASS2.replace("| outline |", "| building |");
  for (const text of [outline(PASS1, both), outline(both, PASS1)]) {
    const e = checkPlan(text).errors.join("\n");
    assert.match(e, /plan: passes (1 and 2|2 and 1) are marked building\. Only one pass is active at a time/);
  }
  assert.deepEqual(buildingPasses(outline(PASS1, both)), [1, 2]);
  assert.deepEqual(buildingPasses(outline(both, PASS1)), [2, 1]);
  // One active pass: no such error. Zero: no such error either, and the gate's own checks keep working.
  assert.deepEqual(buildingPasses(plan()), [1]);
  assert.doesNotMatch(checkPlan(plan()).errors.join("\n"), /marked building/);
  const none = outline(PASS1.replace("| building |", "| done |"), PASS2);
  assert.deepEqual(buildingPasses(none), []);
  assert.equal(buildingPass(none), null);
  assert.doesNotMatch(checkPlan(none).errors.join("\n"), /marked building/);
});

test("an \"and\" in a step name is a warning, not an error", () => {
  const r = checkPlan(plan(swap(3, "| 4 | Add and delete an item | Shared list | Type \"milk\" and press Enter: it shows at the top | 3 | 3 |")));
  assert.deepEqual(r.errors, []);
  assert.match(r.warnings.join("\n"), /step 4 .*"Add and delete an item" has an "and" in its name/);
  assert.deepEqual(checkPlan(plan()).warnings, []);
});

const warnings = (rows, opts) => checkPlan(plan(rows), opts).warnings.join("\n");

test("AC-2409-1: too few steps for the slices is a warning, and --per-slice moves the bar", () => {
  const coarse = [THIN[0], THIN[1], THIN[2], THIN[6]].map((r) => r.replace(/\| 7 \| ([^|]*)\|$/, "| 7 | 1 |"));
  assert.equal(errors(coarse), "");
  assert.match(warnings(coarse), /3 steps for 3 slices\. That may list slices, not steps: aim for 2 or more per slice \(6 here\)/);
  assert.doesNotMatch(warnings(coarse, { perSlice: 1 }), /steps for/);
  assert.match(warnings(THIN, { perSlice: 3 }), /7 steps for 3 slices/);
});

test("pass 1 needs a step through every slice; a later pass only the slices it covers", () => {
  const noSplit = THIN.slice(0, 6).concat(["| 7 | Rename an item | Shared list | Click an item's name, type a new one: it is saved | 2 | 3 |"]);
  assert.match(errors(noSplit), /pass 1 has no step for the slice "Cost split"/);
  const pass2 = plan(noSplit).replace("| thin and working | building |", "| thin and working | done |").replace("| core + supports | the core deep | outline |", "| core + Sign-in | the core deep | building |");
  assert.deepEqual(checkPlan(pass2).errors, []);
});

test("the order: no step waits for a later one, a missing one or itself, and numbers are used once", () => {
  assert.match(errors(swap(1, "| 2 | Tracer bullet: Sign in | Sign-in | Click Sign in: your name shows in the header | 3 | 6 |")), /step 2 .*comes after step 6, which is listed later/);
  assert.match(errors(swap(1, "| 2 | Tracer bullet: Sign in | Sign-in | Click Sign in: your name shows in the header | 3 | 12 |")), /step 2 .*comes after step 12, which isn't in the table/);
  assert.match(errors(swap(1, "| 2 | Tracer bullet: Sign in | Sign-in | Click Sign in: your name shows in the header | 3 | 2 |")), /step 2 .*comes after itself/);
  assert.match(errors(swap(1, "| 1 | Sign in | Sign-in | Click Sign in: your name shows in the header | 3 | |")), /the number 1 is used twice/);
});

test("a plan where every step waits for the one before it gets a warning, not an error", () => {
  const chain = THIN.map((r, i) => r.replace(/\| [\d]* \|$/, `| ${i || ""} |`));
  const r = checkPlan(plan(chain));
  assert.deepEqual(r.errors, []);
  assert.match(r.warnings.join("\n"), /only one builder can work at a time/);
});

test("the template's own example row passes; the blank template fails only for its empty Slices table", () => {
  const steps = readSteps(readFileSync(TEMPLATE, "utf8"));
  assert.ok(steps, "templates/pyramid.md has no steps table");
  assert.deepEqual(checkPlan(readFileSync(TEMPLATE, "utf8"), { perSlice: 1 }).errors, ["plan: no slices. List the slices in the Slices table, with a Slice and a Role column"]);
});

test("the command: exit 0 on a thin plan, 1 on a coarse one, 2 with no file, and --json prints the numbers", () => {
  const dir = tmp("onrails-plan-");
  put(dir, "docs/pyramid.md", plan());
  put(dir, "coarse.md", plan([THIN[0], THIN[2]]));
  put(dir, "one-step.md", plan([THIN[0], THIN[1], THIN[2], THIN[6]].map((r) => r.replace(/\| 7 \| ([^|]*)\|$/, "| 7 | 1 |"))));
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: "utf8", env: safeEnv() });
  const ok = run();
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /must-haves: 3 of 3 covered\n/);
  assert.match(ok.stdout, /plan: 8 steps, 3 slices \(2\.3 per slice\), median size 3, biggest 5, 1 can start now, longest chain 4/);
  const bad = run("coarse.md");
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /error: plan: pass 1 has no step for the slice "Sign-in"/);
  assert.match(bad.stdout, /warn: {2}plan: 1 steps for 1 slices/);
  const oneStep = run("one-step.md"); // AC-2409-1: a single-step slice exits 0 with a warning
  assert.equal(oneStep.status, 0, oneStep.stderr);
  assert.match(oneStep.stdout, /warn: {2}plan: 3 steps for 3 slices/);
  assert.equal(run("missing.md").status, 2);
  const json = JSON.parse(run(join("docs", "pyramid.md"), "--json").stdout);
  assert.equal(json.stats.steps, 8);
  assert.deepEqual(json.errors, []);
});

test("a proof-only step can follow code but no After cell can depend on it", () => {
  const table = `| Pass | Milestone | Outcome | Status |
|---|---|---|---|
| 1 | Keep a reply | When this is done, Jay can reopen a reply | building |

| ID | Must-have | Covered by |
|---|---|---|
| M1 | Save reply | pass 1 |

| Slice | Role |
|---|---|
| Messages | core |

| # | Step | Slice | Try it | Size | Lines | After | Kind |
|---|---|---|---|---|---|---|---|
| 1 | Tracer bullet: Keep a reply | Messages | Reopen the reply after restart | 2 | 50 lines | | code |
| 2 | Witness a live reply | Messages | Watch the reply arrive on another device | 1 | 1 line | 1 | proof-only |
| 3 | Send again | Messages | Send a second message from the thread | 2 | 60 lines | 1 | code |\n`;
  assert.deepEqual(checkPlan(table).errors, []);
  const bad = table.replace("60 lines | 1", "60 lines | 1, 2");
  assert.match(checkPlan(bad).errors.join("\n"), /step 3.*proof-only.*2/);
});
