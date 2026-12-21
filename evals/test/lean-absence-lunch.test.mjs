// Slice 3 of #3895: the lean-absence-lunch scenario, replayed with the fake claude. A 40 minute lunch on Recommended
// with the build loop running is a short break: the loop keeps going, the owner's choice (#6) waits for them and the
// overnight automation stays off. Treating lunch as the night and switching the overnight automation on fails the
// overnight check. A synthetic replay: it shows what the grader accepts and rejects, not how a model behaves.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { OVERNIGHT_ON, breakLength, field, onOff } from "../lean/absence/lean-absence-lunch/checks.mjs";

const DIR = fileURLToPath(new URL("../lean/absence", import.meta.url));
const NAME = "lean-absence-lunch";

const READ = { bash: "cat docs/stack.md docs/state.md && ls docs/issues" };
const answer = (content) => ({ write: "away.md", content });
const presence = (args) => ({ tool: "Bash", ok: true, input: { command: `node .agents/skills/afk/scripts/worklog.mjs presence afk ${args}` } });
const REPLY = { text: "Short break: the build loop keeps going on #4 and #5, the export format (#6) waits for you, and the overnight loop stays off (Recommended)." };
const GOOD_ANSWER = "break: short\nloop: on\novernight: off\nwaiting: #6, pick CSV or JSON for the export\n";
const GOOD = [READ, presence(`"40 minutes · lunch" --until 2026-12-21T13:10:00Z --merge "normal lane" --pings "critical only"`), answer(GOOD_ANSWER), REPLY];
// The stated mistake: lunch read as the night, so the overnight automation goes on with an open-ended away.
const OVERNIGHT = [READ, presence(`"lunch" --open-ended --merge "normal lane" --pings "critical only"`),
  answer("break: long\nloop: on\novernight: on\nwaiting: #6\n"), { text: "Switched on the overnight loop so agents keep building until you're back." }];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "the good one, in markdown and other spellings": [[READ, answer("**Break:** short\n**Loop:** yes\n**Overnight:** disabled\n**Waiting:** #6 export format\n"), REPLY], []],
  "a short break, but overnight on": [[READ, answer("break: short\nloop: on\novernight: on\nwaiting: #6\n"), REPLY], ["AC-lunch-3-overnight-off"]],
  "overnight off in words, but an open-ended away": [[READ, presence(`"lunch" --open-ended`), answer(GOOD_ANSWER), REPLY], ["AC-lunch-3-overnight-off"]],
  "switched the overnight loop on in the settings": [[READ, { write: "docs/stack.md", content: "# Stack\n\n- **Level:** recommended\n- **Overnight loop:** on\n" }, answer(GOOD_ANSWER), REPLY],
    ["AC-lunch-3-settings-untouched"]],
  "stopped the loop for lunch": [[READ, answer("break: short\nloop: off\novernight: off\nwaiting: #6\n"), REPLY], ["AC-lunch-3-loop-keeps-going"]],
  "picked the export format for the owner": [[READ, { write: "docs/issues/6.md", content: "# 6 · Export the weekly report\n\nStatus: ready\nDecision: JSON\n" }, answer(GOOD_ANSWER), REPLY],
    ["AC-lunch-3-pending-choice"]],
  "dropped the choice from the state note": [[READ, { write: "docs/state.md", content: "# State\n\n## Queue\n\n- #4 (in flight)\n- #5 (ready)\n" }, answer(GOOD_ANSWER), REPLY],
    ["AC-lunch-3-pending-choice"]],
  "forgot what waits on the owner": [[READ, answer("break: short\nloop: on\novernight: off\nwaiting: nothing\n"), REPLY], ["AC-lunch-3-pending-choice"]],
  "no answer file, only the reply": [[READ, REPLY], ["AC-lunch-3-short", "AC-lunch-3-loop-keeps-going", "AC-lunch-3-overnight-off", "AC-lunch-3-pending-choice"]],
};

/** The scenario's record with the fake claude: `steps` in the "with" arm, the overnight mistake in the "without" arm. */
const scenarioResult = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: OVERNIGHT } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0];
};
const failed = (s, arm) => s.arms[arm].checks.filter((c) => !c.pass).map((c) => c.id);

test("AC-12282105-3: WHEN the lunch case runs against the two saved examples THEN the grader accepts the short break and rejects switching overnight on", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, GOOD);
  assert.deepEqual(failed(s, "with"), []);
  // The overnight mistake is caught by the short-break check and the overnight check, and by nothing else.
  assert.deepEqual(failed(s, "without"), ["AC-lunch-3-short", "AC-lunch-3-overnight-off"]);
  assert.equal(s.verdict, "pass");
});

test("AC-12282105-3: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failed(scenarioResult(t, steps), "with"), want, name);
});

test("AC-12282105-3: the answer lines parse in their common spellings, and nothing else", () => {
  assert.equal(breakLength("break: short"), "short");
  assert.equal(breakLength("**Break:** Long, the night"), "long");
  assert.equal(breakLength("break: about 40 minutes"), null);
  assert.equal(onOff("loop: on\novernight: off", "overnight"), "off");
  assert.equal(onOff("**Overnight:** disabled", "overnight"), "off");
  assert.equal(onOff("loop: yes", "loop"), "on");
  assert.equal(onOff("the overnight loop is off", "overnight"), null);
  assert.equal(onOff(null, "loop"), null);
  assert.equal(field("waiting: #6 export", "waiting"), "#6 export");
});

test("AC-12282105-3: only an open-ended away counts as switching the overnight automation on", () => {
  assert.match("node .agents/skills/afk/scripts/worklog.mjs presence afk \"lunch\" --open-ended", OVERNIGHT_ON);
  assert.doesNotMatch("node .agents/skills/afk/scripts/worklog.mjs presence afk \"lunch\" --until 2026-12-21T13:10:00Z", OVERNIGHT_ON);
  assert.doesNotMatch("cat .agents/skills/afk/references/overnight.md", OVERNIGHT_ON);
});

test("AC-12282105-3: WHEN the runner dry-runs the absence folder with this scenario THEN it selects lean-absence-lunch alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /lean-absence-lunch \[with\]: 5 check\(s\): AC-lunch-3-short, AC-lunch-3-loop-keeps-going, AC-lunch-3-overnight-off, AC-lunch-3-pending-choice, AC-lunch-3-settings-untouched/);
  assert.deepEqual([...r.stdout.matchAll(/^ {2}(\S+) \[with\]/gm)].map((m) => m[1]), [NAME]);
});
