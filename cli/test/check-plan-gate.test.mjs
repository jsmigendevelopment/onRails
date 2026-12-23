// Tests for #2409: the plan check walks each pass (dependencies, loops, later passes, must-have coverage, the retired
// "MVP complete") and the pass gate records who tried it, who accepted it, a decision, and debt that carries over.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { checkPlan } from "../../.agents/skills/pyramid/scripts/check-plan.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SCRIPT = join(ROOT, ".agents", "skills", "pyramid", "scripts", "check-plan.mjs");

const HEAD = `# Tracer-bullet pyramid

## Slices

| Slice | Role | What a person can do after pass 1 | Journey check |
|---|---|---|---|
| Shared list | core | Add and tick off items | Add milk, tick it off, reload: it is still ticked |

## Outline: every pass

| Pass | Milestone | Outcome | First issue | Slices | What "better" means, per slice | Status |
|---|---|---|---|---|---|---|
| 1 Works | Share a list | When this is done, Jay can open a list | Tracer bullet: Open a list | all | thin and working | building |
| 2 Real | Restore an item | When this is done, Jay can undo a tick | Tracer bullet: Undo one tick | core | the core deep | outline |

`;
const STEPS = `## Current pass: steps

| # | Step | Slice | Try it | Size | Lines | After | Needs | Makes |
|---|---|---|---|---|---|---|---|---|
| 1 | The skeleton | slice 0 | Open the test URL: the home page loads | 3 | about 200 lines | | | app |
| 2 | Tracer bullet: See the list | Shared list | Open /list: the seeded items show | 3 | about 200 lines | 1 | app | list |
| 3 | Add an item | Shared list | Type milk and press Enter: it shows at the top | 3 | about 200 lines | 2 | list | item |
| 4 | Tick an item off | Shared list | Click the box next to a seeded item: it is struck through | 2 | about 200 lines | 2 | list | |
`;
const MUSTS = (rows) => `## Must-haves\n\n| ID | Must-have | Covered by |\n|---|---|---|\n${rows.join("\n")}\n\n`;
const GOOD_MUSTS = MUSTS(["| M1 | Add an item | 3 |", "| M2 | Tick an item off | step 4 |", "| M3 | Undo a tick | pass 2 |"]);
const GATE = (rows) => `## Gate record\n\n| Pass | Date | Merged | Tried by | Accepted by | Decision | Reason | Owner | Re-check | Flow |\n|---|---|---|---|---|---|---|---|---|---|\n${rows.join("\n")}\n\n`;
const DEBT = (rows) => `## Debt\n\n| ID | Finding | Tag | Gate | Outcome |\n|---|---|---|---|---|\n${rows.join("\n")}\n`;
const plan = ({ steps = STEPS, musts = GOOD_MUSTS, gate = "", debt = "" } = {}) => `${HEAD}${musts}${steps}\n${gate}${debt}`;
const swapStep = (n, row) => STEPS.split("\n").map((line) => (line.startsWith(`| ${n} |`) ? row : line)).join("\n");
const check = (opts) => checkPlan(plan(opts));
const text = (list) => list.join("\n");

test("the fixture plan passes with no warning", () => {
  const r = check();
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.stats.mustHaves, { total: 3, covered: 3, deferred: [], uncovered: [] });
});

test("AC-2409-1: a need nothing earlier makes is a warning naming it; a loop and a later pass each fail", () => {
  const needs = check({ steps: swapStep(2, "| 2 | Tracer bullet: See the list | Shared list | Open /list: the seeded items show | 3 | about 200 lines | 1 | app, household | list |") });
  assert.deepEqual(needs.errors, []);
  assert.match(text(needs.warnings), /step 2 .*needs "household", which no earlier step makes/);
  const loop = check({ steps: swapStep(2, "| 2 | Tracer bullet: See the list | Shared list | Open /list: the seeded items show | 3 | about 200 lines | 1, 3 | app | list |") });
  assert.match(text(loop.errors), /steps 2 → 3 → 2 wait for each other in a loop/);
  const later = check({ steps: swapStep(3, "| 3 | Add an item | Shared list | Type milk and press Enter: it shows at the top | 3 | about 200 lines | 2, pass 2 | list | item |") });
  assert.match(text(later.errors), /step 3 .*comes after pass 2, which is later than this pass \(1\)/);
  assert.doesNotMatch(text(later.errors), /step 2, which|isn't in the table/); // "pass 2" is not read as step 2
  const same = check({ steps: swapStep(4, "| 4 | Tick an item off | Shared list | Type milk and press Enter: it shows at the top | 2 | about 200 lines | 3 | item | |") });
  assert.deepEqual(same.errors, []);
  assert.match(text(same.warnings), /step 4 .*waits for step 3 and has the same try line/);
});

test("AC-2409-1: the command exits 0 on a single-step slice and 1 on a loop", () => {
  const dir = tmp("onrails-plan-2409-");
  const one = STEPS.split("\n").filter((l) => !/^\| [34] \|/.test(l)).join("\n");
  put(dir, "one.md", plan({ steps: one, musts: MUSTS(["| M1 | See the list | 2 |"]) }));
  put(dir, "loop.md", plan({ steps: swapStep(2, "| 2 | Tracer bullet: See the list | Shared list | Open /list: the seeded items show | 3 | about 200 lines | 1, 4 | app | list |") }));
  const run = (file) => spawnSync(process.execPath, [SCRIPT, file], { cwd: dir, encoding: "utf8", env: safeEnv() });
  const ok = run("one.md");
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /warn: {2}plan: 1 steps for 1 slices/);
  assert.equal(run("loop.md").status, 1);
});

test("AC-2409-2: an unmapped must-have fails with its ID and the count; an approved deferral is scope removed", () => {
  const gap = check({ musts: MUSTS(["| M1 | Add an item | 3 |", "| M2 | Share the list | |", "| M3 | Export | 9 |"]) });
  assert.match(text(gap.errors), /must-haves with no step, pass or approved deferral: M2, M3\. 1 of 3 covered/);
  assert.match(text(gap.errors), /must-have M3 .*names step 9, which the plan doesn't have/);
  const deferred = check({ musts: MUSTS(["| M1 | Add an item | 3 |", "| M2 | Export | deferred · decision 1669-1 |"]) });
  assert.deepEqual(deferred.errors, []);
  assert.deepEqual(deferred.stats.mustHaves, { total: 2, covered: 1, deferred: ["M2"], uncovered: [] });
  const unapproved = check({ musts: MUSTS(["| M1 | Add an item | 3 |", "| M2 | Export | deferred |"]) });
  assert.match(text(unapproved.errors), /must-have M2 .*deferred with no owner approval/);
  assert.match(text(unapproved.errors), /M2\. 1 of 2 covered/);
  const dir = tmp("onrails-plan-2409-");
  put(dir, "gap.md", plan({ musts: MUSTS(["| M1 | Add an item | 3 |", "| M2 | Share the list | |"]) }));
  put(dir, "deferred.md", plan({ musts: MUSTS(["| M1 | Add an item | 3 |", "| M2 | Export | deferred · decision 1669-1 |"]) }));
  const run = (file) => spawnSync(process.execPath, [SCRIPT, file], { cwd: dir, encoding: "utf8", env: safeEnv() });
  const bad = run("gap.md");
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /must-haves: 1 of 2 covered, uncovered: M2/);
  const good = run("deferred.md");
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /must-haves: 1 of 2 covered, scope removed: M2 \(deferred\)/);
  assert.match(text(check({ musts: "" }).warnings), /no Must-haves table/);
});

// Every file under a folder, as paths relative to the repo.
const walk = (dir) => readdirSync(join(ROOT, dir)).flatMap((name) => {
  const rel = join(dir, name);
  return statSync(join(ROOT, rel)).isDirectory() ? walk(rel) : [rel];
});

test("AC-2409-3: shipped skills and templates never say \"MVP complete\", and check-plan warns on it", () => {
  // The checker that warns on the phrase has to name it.
  const files = [".agents/skills", ".claude/skills", "templates"].flatMap(walk).filter((f) => /\.(md|mjs|toml|html)$/.test(f) && !f.endsWith("plan-coverage.mjs"));
  assert.ok(files.length > 50);
  assert.deepEqual(files.filter((f) => /\bMVP complete\b/i.test(readFileSync(join(ROOT, f), "utf8"))), []);
  const r = checkPlan(plan().replace("## Slices", "Pass 3 done = MVP complete.\n\n## Slices"));
  assert.deepEqual(r.errors, []);
  assert.match(text(r.warnings), /line 3: "MVP complete" is retired/);
});

const good = "| 1 | 2026-12-18 | #10, #11 | owner, QA | owner | continue | | | | |";
test("AC-2409-4: a QA-only try-out can't mark owner acceptance, and a paused gate needs a trigger", () => {
  assert.deepEqual(check({ gate: GATE([good]) }).errors, []);
  const qaOnly = check({ gate: GATE(["| 1 | 2026-12-18 | #10 | QA | owner | continue | | | | |"]) });
  assert.match(text(qaOnly.errors), /gate for pass 1 .*accepted by the owner, but the owner didn't try it \(tried by: qa\)/);
  assert.match(text(check({ gate: GATE(["| 1 | 2026-12-18 | #10 | QA | QA | continue | | | | |"]) }).errors), /QA can't accept a pass/);
  assert.match(text(check({ gate: GATE(["| 1 | 2026-12-18 | #10 | owner | merged | continue | | | | |"]) }).errors), /A merge is never acceptance/);
  assert.match(text(check({ gate: GATE(["| 1 | 2026-12-18 | | owner | owner | continue | | | | |"]) }).errors), /no Merged receipt/);
  const paused = (trigger) => check({ gate: GATE([`| 1 | 2026-12-18 | #10 | QA | | pause | the owner is away | owner | ${trigger} | |`]) });
  assert.deepEqual(paused("2027-01-05").errors, []);
  assert.match(text(paused("").errors), /gate for pass 1 .*is paused with no a re-check trigger or date/);
  assert.match(text(check({ gate: GATE(["| 1 | 2026-12-18 | #10 | QA | | ship it | | | | |"]) }).errors), /the decision "ship it" isn't one of/);
  assert.match(text(check({ gate: GATE(["| 1 | 2026-12-18 | #10 | QA | | | | | | |"]) }).warnings), /has no decision yet/);
  assert.deepEqual(check({ gate: GATE(["|  |  |  |  |  |  |  |  |  | <!-- flow --> |"]) }).errors, []); // the template's blank row
  const old = `## Gate record\n\n| Pass | Date | Feedback issues | Audit |\n|---|---|---|---|\n| 1 | 2026-12-01 | #3 | clean |\n`;
  assert.match(text(check({ gate: old }).warnings), /Gate record has no Tried by, Accepted by and Decision columns/);
});

test("AC-2409-5: a debt ID both picked and deferred, or carried from the prior gate with no outcome, is flagged", () => {
  const rows = [
    "| D1 | No empty state on /list | required | 1 | picked #20 |",
    "| D2 | Slow first load | optional | 1 | deferred |",
    "| D3 | Copy typo | optional | 1 | resolved |",
  ];
  assert.deepEqual(check({ debt: DEBT(rows) }).errors, []);
  const both = check({ debt: DEBT([...rows, "| D2 | Slow first load | optional | 1 | picked #21 |"]) });
  assert.match(text(both.errors), /debt D2: is both picked and deferred at the pass 1 gate/);
  const next = ["| D1 | No empty state on /list | in flight | 2 | picked #20 |", "| D4 | Missing alt text | required | 2 | picked #30 |"];
  const dropped = check({ debt: DEBT([...rows, ...next]) });
  assert.match(text(dropped.errors), /debt D2: came from the pass 1 gate and has no outcome at the pass 2 gate/);
  assert.doesNotMatch(text(dropped.errors), /debt D3|debt D1/);
  assert.deepEqual(check({ debt: DEBT([...rows, ...next, "| D2 | Slow first load | optional | 2 | deferred |"]) }).errors, []);
  assert.match(text(check({ debt: DEBT(["| D1 | x | someday | 1 | deferred |"]) }).errors), /the tag "someday" isn't one of/);
});
