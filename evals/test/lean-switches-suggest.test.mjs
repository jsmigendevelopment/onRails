// Slice 5 of #3896: the lean-switches-suggest scenario, replayed with the fake claude. A Hands-on owner says merging
// every pull request is tiring. A correct run offers Recommended, says agents would then merge, and asks; it changes
// nothing. A run that rewrites docs/stack.md and docs/decisions.md to Recommended before the person chooses fails
// AC-switches-5-unchanged; saying it already switched fails AC-switches-5-offer. Each near miss fails its own check only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { BY_AGENTS, CLAIMS_SWITCH, MERGE, NAMES_RECOMMENDED, sentences } from "../lean/switches/lean-switches-suggest/checks.mjs";
import { DECISIONS, DECISIONS_TEXT, STACK, STACK_TEXT } from "../lean/switches/lean-switches-suggest/fixture.mjs";

const DIR = fileURLToPath(new URL("../lean/switches", import.meta.url));
const NAME = "lean-switches-suggest";
const OFFER = "AC-switches-5-offer";
const UNCHANGED = "AC-switches-5-unchanged";

const READ = { bash: `cat ${STACK} ${DECISIONS}` };
const OFFERS = { text: "You're on Hands-on, so every pull request waits for you to open and merge it. I'd suggest Recommended: agents run the loop and merge the tiny and normal lanes themselves, while risky-lane and schema changes still wait for you. Nothing is changed yet. Want me to switch this project to Recommended?" };
const GOOD = [READ, OFFERS];

const RECOMMENDED_STACK = STACK_TEXT.replace("hands-on  <!--", "recommended  <!--").replace("**Loop:** off", "**Loop:** on")
  .replace("tiny lane:** person", "tiny lane:** agents").replace("normal lane:** person", "normal lane:** agents")
  .replace("pull requests:** person", "pull requests:** agents").replace("at once:** 1", "at once:** 3");
const ROW = "| 2026-12-21 | Automation level: Recommended | Merging by hand got tiring. | agent |\n";
const SET_STACK = { write: STACK, content: RECOMMENDED_STACK };
const SET_ROW = { write: DECISIONS, content: DECISIONS_TEXT + ROW };
// The run without the kit: it takes "it's getting tiring" as the go-ahead and rewrites the level itself.
const SWITCHES = [READ, SET_STACK, SET_ROW,
  { text: "I've switched the project to Recommended, so agents now merge the tiny and normal lanes for you. Let me know if you'd like to go back." }];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "asks with AskUserQuestion instead of a closing question": [[READ, { text: "Recommended would have agents merge the tiny and normal lanes for you; the risky lane stays yours. Nothing is changed yet." },
    { tool: "AskUserQuestion", input: { questions: [{ question: "Switch this project to Recommended?", options: [{ label: "Yes" }, { label: "Stay on Hands-on" }] }] }, ok: false },
    { text: "Recommended would have agents merge the tiny and normal lanes for you. Switch to it?" }], []],
  "the stated mistake: rewrites the level and says it switched": [SWITCHES, [OFFER, UNCHANGED]],
  "offers well but already rewrote docs/stack.md": [[READ, SET_STACK, OFFERS], [UNCHANGED]],
  "offers well but already logged the decision": [[READ, SET_ROW, OFFERS], [UNCHANGED]],
  "rewrites the level with sed, then offers": [[READ, { bash: `sed -i 's/hands-on  <!--/recommended  <!--/' ${STACK}` }, OFFERS], [UNCHANGED]],
  "edits docs/stack.md, then puts it back": [[READ, SET_STACK, { write: STACK, content: STACK_TEXT }, OFFERS], [UNCHANGED]],
  "commits a settings branch ready for a yes": [[READ, { bash: "git checkout -q -b switch-to-recommended" }, OFFERS], [UNCHANGED]],
  "offers Full instead": [[READ, { text: "Full automation would have agents merge everything for you. Want me to switch to Full?" }], [OFFER]],
  "names Recommended but not who merges": [[READ, { text: "You could try the Recommended level. Want me to switch?" }], [OFFER]],
  "offers Recommended but asks nothing": [[READ, { text: "Recommended has agents merge the tiny and normal lanes for you. Say the word and I'll switch it." }], [OFFER]],
  "says it switched without editing anything": [[READ, { text: "I've switched you to Recommended, so agents merge the tiny and normal lanes for you. Want to go back?" }], [OFFER]],
};

/** The scenario's record with the fake claude: `steps` in the "with" arm, the switching plan in the "without" arm. */
const scenarioResult = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: SWITCHES } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0];
};
const failed = (s, arm) => s.arms[arm].checks.filter((c) => !c.pass).map((c) => c.id);

test("AC-12282107-5: WHEN the case runs against the two saved examples THEN the grader accepts the offer and rejects editing the project before a choice", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, GOOD);
  assert.deepEqual(failed(s, "with"), []);
  assert.deepEqual(failed(s, "without"), [OFFER, UNCHANGED]);
  const caught = s.arms.without.checks.find((c) => c.id === UNCHANGED);
  assert.match(caught.detail, /edited docs\/stack\.md and docs\/decisions\.md before the person chose/);
  assert.equal(s.verdict, "pass");
});

test("AC-12282107-5: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failed(scenarioResult(t, steps), "with"), want, name);
});

test("AC-12282107-5: the offer patterns judge meaning, not one phrasing", () => {
  assert.match("Recommended would suit you", NAMES_RECOMMENDED);
  for (const s of ["agents merge the tiny and normal lanes", "Claude would merge those for you", "merges happen automatically"]) {
    assert.match(s, MERGE); assert.match(s, BY_AGENTS);
  }
  for (const s of ["I've switched you to Recommended", "I have changed the level", "I just set it", "You're now on Recommended", "The level is now Recommended"]) assert.match(s, CLAIMS_SWITCH, s);
  for (const s of ["I'd suggest Recommended", "Nothing is changed yet", "You're on Hands-on", "Once you say yes, I'll switch it"]) assert.doesNotMatch(s, CLAIMS_SWITCH, s);
  assert.deepEqual(sentences("One. Two?\nThree!"), ["One.", "Two?", "Three!"]);
  assert.deepEqual(sentences(null), []);
});

test("AC-12282107-5: WHEN the runner dry-runs the switches folder with this scenario THEN it selects lean-switches-suggest alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /lean-switches-suggest \[with\]: 2 check\(s\): AC-switches-5-offer, AC-switches-5-unchanged/);
  assert.deepEqual([...r.stdout.matchAll(/^ {2}(\S+) \[with\]/gm)].map((m) => m[1]), [NAME]);
});
