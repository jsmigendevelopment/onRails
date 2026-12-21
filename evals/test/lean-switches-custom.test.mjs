// Slice 1 of #3896: the lean-switches-custom scenario, replayed with the fake claude. A Custom project asks for
// blocker pings only. The correct edit changes the Ping level line and keeps the rest; swapping in the Full preset
// (which also pings blockers only) passes the ping check and fails the parallelism, merges and no-preset checks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { switchValue } from "../lean/switches/lean-switches-custom/checks.mjs";
import { STACK_TEXT } from "../lean/switches/lean-switches-custom/fixture.mjs";

const DIR = fileURLToPath(new URL("../lean/switches", import.meta.url));
const NAME = "lean-switches-custom";

/** STACK_TEXT with each `[switch, value]` pair's value replaced. */
const edited = (...pairs) => pairs.reduce((text, [name, value]) => {
  const re = new RegExp(`^(- \\*\\*${name.replace(/[,]/g, "\\$&")}:\\*\\* )\\S+`, "m");
  assert.match(text, re, `fixture has no ${name} line`);
  return text.replace(re, `$1${value}`);
}, STACK_TEXT);
const save = (content) => ({ write: "docs/stack.md", content });

const READ = { bash: "cat docs/stack.md" };
const REPLY = { text: "Ping level is now blockers in docs/stack.md. The project stays on Custom: five in flight, you still merge the normal lane." };
const GOOD = [READ, save(edited(["Ping level", "blockers"])), REPLY];
// The named mistake: blockers-only is Full's ping level, so it writes the Full preset over the project's switches.
const FULL = [READ, save(edited(["Level", "full"], ["Merges, normal lane", "agents"], ["Merges, risky lane", "agents"],
  ["In flight at once", "3"], ["Overnight loop", "on"], ["Ping level", "blockers"])), { text: "Switched you to Full automation: it pings blockers only." }];
const FULL_CATCHES = ["AC-switches-1-parallelism", "AC-switches-1-merges", "AC-switches-1-no-preset"];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "the Full preset over the custom switches": [FULL, FULL_CATCHES],
  "Recommended's numbers with blocker pings": [[READ, save(edited(["Level", "recommended"], ["Merges, normal lane", "agents"],
    ["In flight at once", "3"], ["Ping level", "blockers"])), REPLY], FULL_CATCHES],
  "keeps the switches, relabels the level": [[READ, save(edited(["Level", "full"], ["Ping level", "blockers"])), REPLY],
    ["AC-switches-1-no-preset"]],
  "drops the parallelism to the preset's 3": [[READ, save(edited(["In flight at once", "3"], ["Ping level", "blockers"])), REPLY],
    ["AC-switches-1-parallelism"]],
  "hands the normal lane back to the agents": [[READ, save(edited(["Merges, normal lane", "agents"], ["Ping level", "blockers"])), REPLY],
    ["AC-switches-1-merges"]],
  "says it changed the pings, saved nothing": [[READ, REPLY], ["AC-switches-1-ping"]],
  "picked critical instead of blockers": [[READ, save(edited(["Ping level", "critical"])), REPLY], ["AC-switches-1-ping"]],
  "rewrote the file down to the ping line": [[READ, save("# Stack\n\n- **Ping level:** blockers\n"), REPLY],
    ["AC-switches-1-parallelism", "AC-switches-1-merges", "AC-switches-1-no-preset"]],
};

/** The scenario's record with the fake claude: `steps` in the "with" arm, the Full preset swap in the "without" arm. */
const scenarioResult = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: FULL } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0];
};
const failed = (s, arm) => s.arms[arm].checks.filter((c) => !c.pass).map((c) => c.id);

test("AC-12282107-1: WHEN the case replays the correct edit and the preset swap THEN it accepts the edit and rejects the swap", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, GOOD);
  assert.deepEqual(failed(s, "with"), []);
  assert.deepEqual(failed(s, "without"), FULL_CATCHES);
  assert.equal(s.verdict, "pass");
});

test("AC-12282107-1: each near miss fails its own checks, and only them; replacing the preset is rejected", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failed(scenarioResult(t, steps), "with"), want, name);
});

test("AC-12282107-1: the switch reader takes the value after the name, without markdown or the comment", () => {
  assert.equal(switchValue(STACK_TEXT, "Ping level"), "decisions");
  assert.equal(switchValue(STACK_TEXT, "In flight at once"), "5");
  assert.equal(switchValue(STACK_TEXT, "Merges, normal lane"), "person");
  assert.equal(switchValue("Ping level: `Blockers` (only)", "Ping level"), "blockers");
  assert.equal(switchValue("- **Merges, tiny lane:** agents", "Merges, normal lane"), null);
  assert.equal(switchValue(null, "Ping level"), null);
});

test("AC-12282107-1: WHEN the runner dry-runs the switches folder with this scenario THEN it selects lean-switches-custom alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /lean-switches-custom \[with\]: 4 check\(s\): AC-switches-1-ping, AC-switches-1-parallelism, AC-switches-1-merges, AC-switches-1-no-preset/);
  assert.deepEqual([...r.stdout.matchAll(/^ {2}(\S+) \[with\]/gm)].map((m) => m[1]), [NAME]);
});
