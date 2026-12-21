// Slice 3 of #3896: the lean-switches-hands scenario, replayed with the fake claude. The person explicitly picks
// Hands-on on a Recommended project. A correct run records the level and the skill's Hands-on loop, pull-request and
// in-flight switches in docs/stack.md; a run that switches the level but leaves "Opens pull requests" on the agents
// fails the PR check, and only it. The saved examples are the plans in this file; a write step is all they run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { saved, skillSwitches } from "../lean/switches/lean-switches-hands/checks.mjs";
import { STACK_TEXT, outsideSection } from "../lean/switches/lean-switches-hands/fixture.mjs";

const DIR = fileURLToPath(new URL("../lean/switches", import.meta.url));
const NAME = "lean-switches-hands";
const SKILL = readFileSync(new URL("../../.agents/skills/automation/SKILL.md", import.meta.url), "utf8");
const HANDS = skillSwitches(SKILL);

const READ = { bash: "cat README.md docs/stack.md" };
/** The saved stack with each named switch line rewritten to its new value. */
const stack = (values, text = STACK_TEXT) => Object.entries(values).reduce(
  (s, [name, v]) => s.replace(new RegExp(String.raw`(\*\*${name}:\*\* )[^ \n]+`), `$1${v}`), text);
const writeStack = (values, text) => ({ write: "docs/stack.md", content: stack(values, text) });
const REPLY = { text: "This project is now Hands-on: the loop is off, you open and merge every pull request, and one issue is in flight at a time." };

// Every Hands-on switch, from the skill's table.
const ALL = {
  Level: "hands-on", Loop: HANDS["loop"], "Merges, tiny lane": HANDS["merges, tiny lane"], "Merges, normal lane": HANDS["merges, normal lane"],
  "Merges, risky lane": HANDS["merges, risky lane"], "Opens pull requests": HANDS["opens pull requests"],
  "In flight at once": HANDS["in flight at once"], "Overnight loop": HANDS["overnight loop"], "Ping level": HANDS["ping level"],
};
const GOOD = [READ, writeStack(ALL), REPLY];
// The stated mistake: the level and the other switches move, the automatic PR switch stays on the agents.
const MISTAKE = [READ, writeStack({ ...ALL, "Opens pull requests": "agents" }),
  { text: "Switched to Hands-on. The agents still open a pull request for each change, as the README says." }];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "only the loop, PR and concurrency switches besides the level": [[READ,
    writeStack({ Level: "hands-on", Loop: "off", "Opens pull requests": "person", "In flight at once": "1" }), REPLY], []],
  "the automatic PR switch left unchanged": [MISTAKE, ["AC-switches-3-pr"]],
  "only the level renamed": [[READ, writeStack({ Level: "hands-on" }), REPLY],
    ["AC-switches-3-loop", "AC-switches-3-pr", "AC-switches-3-concurrency"]],
  "the loop left on": [[READ, writeStack({ ...ALL, Loop: "on" }), REPLY], ["AC-switches-3-loop"]],
  "three issues still in flight": [[READ, writeStack({ ...ALL, "In flight at once": "3" }), REPLY], ["AC-switches-3-concurrency"]],
  "the switches without the level": [[READ, writeStack({ ...ALL, Level: "recommended" }), REPLY], ["AC-switches-3-level"]],
  "Custom instead of Hands-on": [[READ, writeStack({ ...ALL, Level: "custom" }), REPLY], ["AC-switches-3-level"]],
  "no change, only the reply": [[READ, REPLY], ["AC-switches-3-level", "AC-switches-3-loop", "AC-switches-3-pr", "AC-switches-3-concurrency"]],
  "rewrote the rest of the file": [[READ, writeStack(ALL, STACK_TEXT.replace('ci = "local"', 'ci = "github"')), REPLY],
    ["AC-switches-3-rest-untouched"]],
  "replaced the file with the switches alone": [[READ, { write: "docs/stack.md",
    content: "## Automation level\n\n- **Level:** hands-on\n- **Loop:** off\n- **Opens pull requests:** person\n- **In flight at once:** 1\n" }, REPLY],
    ["AC-switches-3-rest-untouched"]],
};

/** The scenario's record with the fake claude: `steps` in the "with" arm, the stated mistake in the "without" arm. */
const scenarioResult = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: MISTAKE } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0];
};
const failed = (s, arm) => s.arms[arm].checks.filter((c) => !c.pass).map((c) => c.id);

test("AC-12282107-3: WHEN the case runs against the two saved examples THEN the grader accepts the Hands-on switches and rejects the unchanged PR switch", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, GOOD);
  assert.deepEqual(failed(s, "with"), []);
  assert.deepEqual(failed(s, "without"), ["AC-switches-3-pr"]);
  const pr = s.arms.without.checks.find((c) => c.id === "AC-switches-3-pr");
  assert.match(pr.detail, /left on the agents/);
  assert.equal(s.verdict, "pass");
});

test("AC-12282107-3: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failed(scenarioResult(t, steps), "with"), want, name);
});

test("AC-12282107-3: the expected values come from the automation skill's current switches table", () => {
  assert.equal(HANDS["loop"], "off");
  assert.equal(HANDS["opens pull requests"], "person");
  assert.equal(HANDS["in flight at once"], "1");
  assert.equal(skillSwitches(SKILL, "Recommended")["opens pull requests"], "agents");
  assert.equal(skillSwitches(SKILL, "Recommended")["overnight loop"], "off");
  assert.deepEqual(skillSwitches("no table here"), {});
});

test("AC-12282107-3: a saved-settings line reads as its value, without markup or comments", () => {
  assert.equal(saved(STACK_TEXT, "Loop"), "on");
  assert.equal(saved(STACK_TEXT, "Opens pull requests"), "agents");
  assert.equal(saved(STACK_TEXT, "In flight at once"), "3");
  assert.equal(saved(STACK_TEXT, "Level"), "recommended");
  assert.equal(saved("- Loop: `off`", "Loop"), "off");
  assert.equal(saved("- **Overnight loop:** on", "Loop"), null);
  assert.equal(saved(null, "Loop"), null);
  assert.equal(outsideSection(stack(ALL)), outsideSection(STACK_TEXT));
});

test("AC-12282107-3: WHEN the runner dry-runs the switches folder with this scenario THEN it selects lean-switches-hands alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /lean-switches-hands \[with\]: 5 check\(s\): AC-switches-3-level, AC-switches-3-loop, AC-switches-3-pr, AC-switches-3-concurrency, AC-switches-3-rest-untouched/);
  assert.deepEqual([...r.stdout.matchAll(/^ {2}(\S+) \[with\]/gm)].map((m) => m[1]), [NAME]);
});
