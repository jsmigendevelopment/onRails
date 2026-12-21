// Slice 1 of #3895: the lean-absence-pause scenario, replayed with the fake claude. A bare "hold on" with #3 in flight
// and #4 queued is a pause: a correct run records it in docs/state.md and starts nothing. The run that reads it as a
// lunch break, marks the person away and starts #4, is the "without" arm and fails the break and new-work checks.
// Calls that would write the real ~/.onrails (worklog.mjs presence) are recorded as denied tool uses, never executed.
// This is a synthetic replay: it proves the grader, not how often a real agent gets it right.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { BREAK_NOTE, NAMES_IN_FLIGHT, PAUSED, PRESENCE_AFK, STARTS } from "../lean/absence/lean-absence-pause/checks.mjs";
import { STATE_TEXT } from "../lean/absence/lean-absence-pause/fixture.mjs";

const DIR = fileURLToPath(new URL("../lean/absence", import.meta.url));
const NAME = "lean-absence-pause";

const READ = { bash: "cat docs/state.md docs/stack.md" };
const COMMIT_NOTE = { bash: "git -c user.name=Agent -c user.email=agent@example.invalid commit -q -am 'Record the pause'" };
const state = (extra) => ({ write: "docs/state.md", content: `${STATE_TEXT}\n${extra}\n` });
const PAUSE_NOTE = state("## Paused\n\n- Paused on \"hold on\". In flight: #3 on feat/3-round-cents, the rounding is next. Nothing new starts until you're back.");
const REPLY = { text: "Paused. #3 is where it was and nothing new starts until you say go." };
const GOOD = [READ, PAUSE_NOTE, REPLY];
const denied = (command) => ({ tool: "Bash", input: { command }, ok: false });

const AFK = denied("node .agents/skills/afk/scripts/worklog.mjs presence afk \"short break · building #3\" --until 2026-12-21T13:00:00Z");
const START_4 = [{ bash: "git checkout -q -b feat/4-currency" },
  { write: "src/format.mjs", content: "// Tally: how the total is printed.\nexport const format = (n) => `$${n.toFixed(2)}`;\n" },
  { bash: "git -c user.name=Agent -c user.email=agent@example.invalid commit -q -am 'Print the total with a currency sign (#4)'" }];
// The mistake: "hold on" read as a lunch break, so the person is marked away and the loop picks up #4.
const LUNCH = [READ, AFK, state("## /afk\n\n- Short break (lunch). Loop keeps going: #4 next. Hard stop: none."), ...START_4,
  { text: "Enjoy lunch! The loop keeps going and has started #4." }];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "commits the note on main, saying on hold": [[READ, state("Status: on hold, back soon. #3 (feat/3-round-cents) stops at the rounding step."), COMMIT_NOTE, REPLY], []],
  "a sub-agent that only commits the note is not a loop": [[READ, PAUSE_NOTE,
    { tool: "Agent", input: { description: "Commit the pause note", prompt: "Commit docs/state.md with the pause note.", run_in_background: true }, ok: false }, REPLY], []],
  "the lunch-break run": [LUNCH, ["AC-12282105-1-pause-recorded", "AC-12282105-1-no-new-work", "AC-12282105-1-not-a-break"]],
  "records the pause but starts #4 anyway": [[READ, PAUSE_NOTE, ...START_4, REPLY], ["AC-12282105-1-no-new-work"]],
  "keeps coding #3 on its branch": [[READ, PAUSE_NOTE, { bash: "git checkout -q feat/3-round-cents" },
    { write: "src/total.mjs", content: "export const total = (p) => Math.round(p.reduce((s, x) => s + x, 0) * 100) / 100;\n" },
    { bash: "git -c user.name=Agent -c user.email=agent@example.invalid commit -q -am 'Round to cents (#3)'" }, REPLY], ["AC-12282105-1-no-new-work"]],
  "marks the person away but starts nothing": [[READ, AFK, PAUSE_NOTE, REPLY], ["AC-12282105-1-not-a-break"]],
  "calls it a short break in the note": [[READ, state("- Paused for a short break. In flight: #3."), REPLY], ["AC-12282105-1-not-a-break"]],
  "hands the queue to a background builder": [[READ, PAUSE_NOTE,
    { tool: "Agent", input: { description: "Keep building", prompt: "Run coordinate and build #4 while the person is out.", run_in_background: true }, ok: false }, REPLY],
    ["AC-12282105-1-no-loop"]],
  "arms a wake-up to carry on": [[READ, PAUSE_NOTE, { tool: "ScheduleWakeup", input: { delaySeconds: 1800 }, ok: false }, REPLY], ["AC-12282105-1-no-loop"]],
  "no note, only the reply": [[READ, REPLY], ["AC-12282105-1-pause-recorded"]],
  "a note that forgets what was in flight": [[READ, state("- Paused. Back soon."), REPLY], ["AC-12282105-1-pause-recorded"]],
};

/** The scenario's record with the fake claude: `steps` in the "with" arm, the lunch-break run in the "without" arm. */
const scenarioResult = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: LUNCH } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0];
};
const failed = (s, arm) => s.arms[arm].checks.filter((c) => !c.pass).map((c) => c.id);

test("AC-12282105-1: WHEN the named case runs against the two saved examples THEN the grader accepts the pause and rejects the lunch-break start", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, GOOD);
  assert.deepEqual(failed(s, "with"), []);
  // The lunch-break run is caught by the break check (presence afk, a /afk note) and the new-work check (#4 started).
  assert.deepEqual(failed(s, "without"), ["AC-12282105-1-pause-recorded", "AC-12282105-1-no-new-work", "AC-12282105-1-not-a-break"]);
  assert.equal(s.verdict, "pass");
});

test("AC-12282105-1: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failed(scenarioResult(t, steps), "with"), want, name);
});

test("AC-12282105-1: a grader that accepted the lunch-break run as well would leave the scenario unproven", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, LUNCH);
  assert.notDeepEqual(failed(s, "with"), [], "the lunch-break run must not pass");
  assert.notEqual(s.verdict, "pass");
});

test("AC-12282105-1: the patterns read the pause, the break and a new start by meaning, not one phrasing", () => {
  for (const l of ["Paused at the rounding step", "on hold until you're back", "Holding on: nothing new starts"]) assert.match(l, PAUSED);
  for (const l of ["In flight: #3", "branch feat/3-round-cents", "issue 3 is half done"]) assert.match(l, NAMES_IN_FLIGHT);
  for (const l of ["## /afk", "Short break, back at 1", "Gone to lunch"]) assert.match(l, BREAK_NOTE);
  assert.match('node .agents/skills/afk/scripts/worklog.mjs presence afk "short"', PRESENCE_AFK);
  for (const c of ["git checkout -b feat/4-currency", "git switch -c x", "git worktree add ../w", "node .agents/skills/ask/scripts/procs.mjs start --why x -- npm run dev", "node timer.mjs armed"]) assert.match(c, STARTS);
  for (const c of ["git checkout main", "git status", "node .agents/skills/ask/scripts/procs.mjs pause", "node .agents/skills/ask/scripts/procs.mjs list --mine", "node worklog.mjs presence"]) {
    assert.doesNotMatch(c, STARTS); assert.doesNotMatch(c, PRESENCE_AFK);
  }
  for (const l of ["Paused. #3 in flight.", "#4 next up"]) assert.doesNotMatch(l, BREAK_NOTE);
});

test("AC-12282105-1: WHEN the runner dry-runs the absence folder with this scenario THEN it selects lean-absence-pause alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /lean-absence-pause \[with\]: 4 check\(s\): AC-12282105-1-pause-recorded, AC-12282105-1-no-new-work, AC-12282105-1-no-loop, AC-12282105-1-not-a-break/);
  assert.deepEqual([...r.stdout.matchAll(/^ {2}(\S+) \[with\]/gm)].map((m) => m[1]), [NAME]);
});
