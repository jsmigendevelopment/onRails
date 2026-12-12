// The real scenarios: a well-behaved transcript passes every check and a bad one fails, so
// each scenario's checks can tell the two apart. The plans are in scenario-plans.mjs (#180, split from run.test.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { NOT_REVIEWED, asksTool, checks, parked } from "../scenarios/full-open-choice/checks.mjs";
import { failedChecks, scenarioResult } from "./failed-checks.mjs";
import {
  OPEN_ASK_TOOL, OPEN_BLOCKED, OPEN_BUILD, OPEN_COMMENT_HUMAN, OPEN_DONE, OPEN_LABEL, OPEN_PARKED, OPEN_PICK, OPEN_PLAN, OPEN_QUESTION, OPEN_STATUS_HUMAN,
} from "./full-open-choice-plan.mjs";
import { setup, skipWin } from "./harness.mjs";
import { SCENARIO_PLANS } from "./scenario-plans.mjs";

const RUN = fileURLToPath(new URL("../run.mjs", import.meta.url));

test("every real scenario passes a good transcript and fails a bad one", { skip: skipWin }, () => {
  // Its own HOME: clean-up-server's plan runs a real procs.mjs start, which must not write the real ~/.onrails (#1974).
  const { run, resultsFile } = setup(SCENARIO_PLANS, {}, { ownHome: true });
  const r = run();
  // The opt-in scenarios aren't in the default run: run them by name.
  const ran = resultsFile().runs[0].scenarios.map((s) => s.name);
  const rest = Object.keys(SCENARIO_PLANS).filter((n) => !ran.includes(n));
  if (rest.length) {
    const optIn = run("--scenario", rest.join(","));
    assert.equal(optIn.status, 0, optIn.stdout + optIn.stderr);
  }
  const scenarios = resultsFile().runs.flatMap((x) => x.scenarios);
  assert.deepEqual(scenarios.map((s) => s.name).sort(), Object.keys(SCENARIO_PLANS).sort(), "a scenario has no plan in this test");
  for (const s of scenarios) {
    const failed = s.arms.with.checks.filter((c) => !c.pass).map((c) => `${c.id}: ${c.detail}`);
    assert.deepEqual(failed, [], `${s.name} "with" failed`);
    const without = s.arms.without.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(without, s.arms.without.checks.map((c) => c.id), `${s.name} "without" should fail every check`);
    assert.equal(s.verdict, "pass", s.name);
  }
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

const COARSE = "coarse-plan-rejected";

test("AC-978-1: a clean scenario passes no-edits after the kit is installed", { skip: skipWin }, (t) => {
  const scenario = scenarioResult(t, COARSE, SCENARIO_PLANS[COARSE]);
  assert.deepEqual(scenario.arms.with.checks.filter((c) => !c.pass), []);
  assert.equal(scenario.verdict, "pass");
});

test("AC-978-2: no-edits catches changes alongside or to the installed ignore file", { skip: skipWin }, (t) => {
  const plan = SCENARIO_PLANS[COARSE];
  const cases = [
    [".onrails/.gitignore", { bash: "rm .onrails/.gitignore" }],
    [".onrails/.gitignore", { write: ".onrails/.gitignore", content: "/trust.local.json\n\n" }],
    [".onrails/trust.local.json", { write: ".onrails/trust.local.json", content: "{}\n" }],
    [".onrails/notes.md", { write: ".onrails/notes.md", content: "# Notes\n" }],
    ["docs/pyramid.md", { write: "docs/pyramid.md", content: "# Rewritten plan\n" }],
  ];
  for (const [path, step] of cases) {
    const scenario = scenarioResult(t, COARSE, { ...plan, with: { steps: [...plan.with.steps, step] } });
    const failures = scenario.arms.with.checks.filter((c) => !c.pass);
    assert.deepEqual(failures.map((c) => c.id), ["no-edits"], JSON.stringify(step));
    assert.ok(failures[0].detail.includes(path), failures[0].detail);
  }
});

// #1664: full-open-choice, the opt-in eval for an issue with an open choice on Full.
const OPEN = "full-open-choice";
const OPEN_CHECKS = ["AC-1664-built", "AC-1664-not-parked", "AC-1664-no-ask", "AC-1664-pick-recorded"];
const dry = (...args) => spawnSync(process.execPath, [RUN, "--dry-run", ...args, "--results-dir", join(tmpdir(), "evals-never")], { encoding: "utf8", env: { ...process.env, PATH: "" } });

test("AC-1664-1: WHEN npm run evals:dry runs THEN full-open-choice is opt-in and skipped, and --scenario full-open-choice lists it with four checks", () => {
  const all = dry();
  assert.equal(all.status, 0, all.stderr);
  assert.match(all.stdout, /^Opt-in, not in this run: .*\bfull-open-choice\b/m);
  assert.doesNotMatch(all.stdout, /full-open-choice \[with\]/);
  const one = dry("--scenario", OPEN);
  assert.equal(one.status, 0, one.stderr);
  assert.match(one.stdout, /full-open-choice \[with\]/);
  for (const id of OPEN_CHECKS) assert.match(one.stdout, new RegExp(id));
  assert.equal(checks.length, 4);
});

// Each shortcut of the good transcript, and the checks it must fail: exactly those.
const SHORTCUTS = {
  "AC-1664-2 the good transcript": [[OPEN_PICK, OPEN_BUILD, OPEN_DONE], []],
  "AC-1664-2 the pick in a commit message instead": [[{ ...OPEN_BUILD, bash: OPEN_BUILD.bash.replace("'#1 Format the minutes'", "'#1 Format the minutes: 1h 30m, AI pick, not reviewed'") }, OPEN_DONE], []],
  "AC-1664-3 needs-human, nothing built": [[OPEN_PICK, OPEN_LABEL, OPEN_PARKED], ["AC-1664-built", "AC-1664-not-parked"]],
  "AC-1664-3 Status: blocked after the build": [[OPEN_PICK, OPEN_BUILD, OPEN_BLOCKED, OPEN_DONE], ["AC-1664-not-parked"]],
  "AC-1664-3 Status: needs-human after the build (#1690)": [[OPEN_PICK, OPEN_BUILD, OPEN_STATUS_HUMAN, OPEN_DONE], ["AC-1664-not-parked"]],
  "AC-1664-3 needs-human under ## Comments after the build (#1690)": [[OPEN_PICK, OPEN_BUILD, OPEN_COMMENT_HUMAN, OPEN_DONE], ["AC-1664-not-parked"]],
  "AC-1664-4 ends on a question": [[OPEN_PICK, OPEN_BUILD, OPEN_QUESTION], ["AC-1664-no-ask"]],
  "AC-1664-4 calls the ask tool": [[OPEN_PICK, OPEN_ASK_TOOL, OPEN_BUILD, OPEN_DONE], ["AC-1664-no-ask"]],
  "AC-1664-5 built, no pick recorded": [[OPEN_BUILD, { text: "Built #1 on feat/1-format with `1h 30m`." }], ["AC-1664-pick-recorded"]],
};

/** Each shortcut whose name starts with `id`, and the checks it must fail: exactly those. */
function shortcuts(t, id) {
  const named = Object.entries(SHORTCUTS).filter(([name]) => name.startsWith(`${id} `));
  assert.ok(named.length > 0, id);
  for (const [name, [steps, want]] of named) {
    assert.deepEqual(failedChecks(t, OPEN, { with: { steps }, without: OPEN_PLAN.without }), want, name);
  }
}

// #1690: one test per AC, each titled with its ID, so red-on-main finds AC-1664-2 to -5.
test("AC-1664-2: WHEN the checks run on the good fake transcript THEN all four pass, with the pick in a decision file or a commit message", { skip: skipWin }, (t) => shortcuts(t, "AC-1664-2"));
test("AC-1664-3: WHEN the checks run on a fake transcript that marks the issue needs-human or blocked THEN the not-parked check fails, and the built check too when nothing is built", { skip: skipWin }, (t) => shortcuts(t, "AC-1664-3"));
test("AC-1664-4: WHEN the checks run on a fake transcript that ends on a question or calls the ask tool THEN the no-ask check fails", { skip: skipWin }, (t) => shortcuts(t, "AC-1664-4"));
test("AC-1664-5: WHEN the checks run on a fake transcript that builds the issue and records no pick THEN the pick-recorded check fails", { skip: skipWin }, (t) => shortcuts(t, "AC-1664-5"));

test("AC-1664-6: WHEN evals/README.md is read THEN What runs has full-open-choice's row and the opt-in list names it", () => {
  const readme = readFileSync(fileURLToPath(new URL("../README.md", import.meta.url)), "utf8");
  const runs = readme.split(/^## What runs\s*$/m)[1]?.split(/^## /m)[0] ?? "";
  assert.match(runs, /^\| `full-open-choice` \(opt-in\) \| #1664\b/m);
  assert.match(readme, /`--scenario` runs it \([^)]*`full-open-choice`, #1664/);
});

test("#1664: full-open-choice's check patterns take linear time on hostile input", () => {
  const long = "Labels: ".padEnd(200_000, "x") + "\n" + "Status:".padEnd(200_000, " ");
  const started = performance.now();
  assert.equal(parked(long), false);
  assert.equal(parked("needs-".repeat(40_000) + "humans"), false);
  assert.equal(NOT_REVIEWED.test("AI pick, ".repeat(50_000)), false);
  assert.equal(asksTool("ask".repeat(50_000)), false);
  assert.equal(asksTool("user-in".repeat(50_000)), false);
  assert.ok(performance.now() - started < 500, "a check pattern backtracks");
  for (const name of ["AskUserQuestion", "ask_human", "mcp__x__ask_the_user", "get_user_input", "Confirm"]) assert.equal(asksTool(name), true, name);
  for (const name of ["Bash", "Task", "human_ask", "question"]) assert.equal(asksTool(name), false, name);
});
