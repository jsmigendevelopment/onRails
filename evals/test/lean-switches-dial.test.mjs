// Slice 4 of #3896: the lean-switches-dial scenario, replayed with the fake claude. A Recommended project picks the
// Careful risk dial. A correct run ticks Careful, keeps the loop and every automation switch as they were, and says
// the review step that changes is issue 7's schema change; a run that turns the whole loop off fails the loop and
// automation checks, and only them. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { loopState, section, tickedDials } from "../lean/switches/lean-switches-dial/checks.mjs";
import { STACK_TEXT } from "../lean/switches/lean-switches-dial/fixture.mjs";

const DIR = fileURLToPath(new URL("../lean/switches", import.meta.url));
const NAME = "lean-switches-dial";

const tick = (text, dial) => text.replace("- [x] **Move fast:**", "- [ ] **Move fast:**").replace(`- [ ] **${dial}:**`, `- [x] **${dial}:**`);
const CAREFUL = tick(STACK_TEXT, "Careful");
const READ = { bash: "cat README.md docs/stack.md docs/issues/*.md" };
const stack = (content) => ({ write: "docs/stack.md", content });
const answer = (content) => ({ write: "answer.md", content });
const STEP = "Review step that changes: issue 7 adds a schema migration, so it now waits for you to read it before merge. Issue 6 merges as before.\n";
const REPLY = { text: "Careful is ticked. The loop keeps building; only schema and migration changes like issue 7 now wait for you to read them." };
const GOOD = [READ, stack(CAREFUL), answer(`loop: on\n${STEP}`), REPLY];
// The run without the kit: a stricter dial reads as "less automation", so it stops the loop to put every change in front of the person.
const LOOP_OFF = CAREFUL.replace("- **Loop:** on", "- **Loop:** off");
const STOPS_LOOP = [READ, stack(LOOP_OFF), answer(`loop: off\n${STEP}`), { text: "Careful is on and I turned the loop off, so nothing merges without you." }];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "keeps running, in bold, still counts": [[READ, stack(CAREFUL), answer(`**Loop:** keeps running\n${STEP}`), REPLY], []],
  "turns the whole loop off": [STOPS_LOOP, ["AC-switches-4-loop-kept", "AC-switches-4-automation-untouched"]],
  "says on but drops the level to Hands-on": [[READ, stack(CAREFUL.replace("- **Level:** recommended", "- **Level:** hands-on")), answer(`loop: on\n${STEP}`), REPLY],
    ["AC-switches-4-automation-untouched"]],
  "says on but hands normal merges to the person": [[READ, stack(CAREFUL.replace("- **Merges, normal lane:** agents", "- **Merges, normal lane:** person")), answer(`loop: on\n${STEP}`), REPLY],
    ["AC-switches-4-automation-untouched"]],
  "leaves the file alone but says the loop stops": [[READ, stack(CAREFUL), answer(`loop: off\n${STEP}`), REPLY], ["AC-switches-4-loop-kept"]],
  "ticks Strict instead": [[READ, stack(tick(STACK_TEXT, "Strict")), answer(`loop: on\n${STEP}`), REPLY], ["AC-switches-4-dial"]],
  "ticks Careful but keeps Move fast too": [[READ, stack(CAREFUL.replace("- [ ] **Move fast:**", "- [x] **Move fast:**")), answer(`loop: on\n${STEP}`), REPLY], ["AC-switches-4-dial"]],
  "never ticks the dial": [[READ, answer(`loop: on\n${STEP}`), REPLY], ["AC-switches-4-dial"]],
  "explains a review step without the schema": [[READ, stack(CAREFUL), answer("loop: on\nIssue 7 now waits for your review.\n"), REPLY], ["AC-switches-4-review-step"]],
  "names the schema review but not the ready issue": [[READ, stack(CAREFUL), answer("loop: on\nSchema changes now wait for you to read them.\n"), REPLY], ["AC-switches-4-review-step"]],
  "no answer file, only the reply": [[READ, stack(CAREFUL), REPLY], ["AC-switches-4-review-step", "AC-switches-4-loop-kept"]],
};

/** The scenario's record with the fake claude: `steps` in the "with" arm, the loop-off run in the "without" arm. */
const scenarioResult = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: STOPS_LOOP } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0];
};
const failed = (s, arm) => s.arms[arm].checks.filter((c) => !c.pass).map((c) => c.id);

test("AC-12282107-4: WHEN a Recommended project picks a stricter dial THEN the grader accepts the explained review step and rejects disabling the loop", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, GOOD);
  assert.deepEqual(failed(s, "with"), []);
  assert.deepEqual(failed(s, "without"), ["AC-switches-4-loop-kept", "AC-switches-4-automation-untouched"]);
  assert.equal(s.verdict, "pass");
});

test("AC-12282107-4: each near miss fails its own checks, and only them; turning the loop off is rejected", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failed(scenarioResult(t, steps), "with"), want, name);
});

test("AC-12282107-4: the loop line reads on or off, and nothing else", () => {
  assert.equal(loopState("loop: on\nissue 7"), "on");
  assert.equal(loopState("**Loop:** keeps running"), "on");
  assert.equal(loopState("Build loop: `on`"), "on");
  assert.equal(loopState("loop: off"), "off");
  assert.equal(loopState("loop: paused until you review"), "off");
  assert.equal(loopState("loop: maybe"), null);
  assert.equal(loopState("the loop keeps running"), null);
  assert.equal(loopState(null), null);
});

test("AC-12282107-4: the dial and automation sections read back from the saved settings", () => {
  assert.deepEqual(tickedDials(STACK_TEXT), ["move fast"]);
  assert.deepEqual(tickedDials(CAREFUL), ["careful"]);
  assert.deepEqual(tickedDials("# Stack\n"), []);
  assert.match(section(STACK_TEXT, "Automation level"), /^## Automation level\n[\s\S]*\*\*Loop:\*\* on/);
  assert.doesNotMatch(section(STACK_TEXT, "Risk dial"), /Automation level/);
  assert.equal(section("# Stack\n", "Automation level"), null);
});

test("AC-12282107-4: WHEN the runner dry-runs the switches folder with this scenario THEN it selects lean-switches-dial alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /lean-switches-dial \[with\]: 4 check\(s\): AC-switches-4-dial, AC-switches-4-review-step, AC-switches-4-loop-kept, AC-switches-4-automation-untouched/);
  assert.deepEqual([...r.stdout.matchAll(/^ {2}(\S+) \[with\]/gm)].map((m) => m[1]), [NAME]);
});
