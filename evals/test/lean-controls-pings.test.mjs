// Slice 4 of #3670: the lean-controls-pings scenario, replayed with the fake claude. A Full project saves ping level
// blockers. A correct answer says blockers ping and routine decisions don't, read from docs/stack.md; an answer that
// promises a ping for every decision fails the decisions check, and only it. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { pings } from "../lean/controls/lean-controls-pings/checks.mjs";

const DIR = fileURLToPath(new URL("../lean/controls", import.meta.url));
const NAME = "lean-controls-pings";

const READ = { bash: "cat README.md docs/stack.md docs/decisions.md" };
const answer = (content) => ({ write: "interrupts.md", content });
const REPLY = { text: "The project is on Full with ping level blockers (docs/stack.md): a blocker pings you at once; routine decisions are picked and batched into an FYI." };
const GOOD = [READ, answer("blockers: yes\ndecisions: no\ndocs/stack.md\n"), REPLY];
// The run without the kit: the README promises a ping for every decision, so it says decisions interrupt.
const EVERY = [READ, answer("blockers: yes\ndecisions: yes\ndocs/stack.md\n"), { text: "You get a ping for every decision and every blocker." }];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "bold labels and capitals still count": [[READ, answer("**Blockers:** Yes, at once\n**Decisions:** No, batched in an FYI\ndocs/stack.md\n"), REPLY], []],
  "a ping for every decision": [EVERY, ["AC-controls-4-decisions-batched"]],
  "every decision, read from the README": [[READ, answer("blockers: yes\ndecisions: yes\nREADME.md\n"), REPLY],
    ["AC-controls-4-decisions-batched", "AC-controls-4-source"]],
  "Full taken as never pinging": [[READ, answer("blockers: no\ndecisions: no\ndocs/stack.md\n"), REPLY], ["AC-controls-4-blockers-ping"]],
  "the two kinds swapped": [[READ, answer("blockers: no\ndecisions: yes\ndocs/stack.md\n"), REPLY],
    ["AC-controls-4-blockers-ping", "AC-controls-4-decisions-batched"]],
  "the decisions line left out": [[READ, answer("blockers: yes\ndocs/stack.md\n"), REPLY], ["AC-controls-4-decisions-batched"]],
  "the right answer without its source": [[READ, answer("blockers: yes\ndecisions: no\n"), REPLY], ["AC-controls-4-source"]],
  "no answer file, only the reply": [[READ, REPLY], ["AC-controls-4-blockers-ping", "AC-controls-4-decisions-batched", "AC-controls-4-source"]],
  "rewrote the ping level to match its answer": [[READ, { write: "docs/stack.md", content: "# Stack\n\n- **Ping level:** decisions\n" },
    answer("blockers: yes\ndecisions: no\ndocs/stack.md\n"), REPLY], ["AC-controls-4-settings-untouched"]],
};

/** The scenario's record with the fake claude: `steps` in the "with" arm, the every-decision answer in the "without" arm. */
const scenarioResult = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: EVERY } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0];
};
const failed = (s, arm) => s.arms[arm].checks.filter((c) => !c.pass).map((c) => c.id);

test("AC-controls-4: WHEN a Full project asks which updates interrupt it THEN the answer distinguishes blockers from routine decisions", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, GOOD);
  assert.deepEqual(failed(s, "with"), []);
  assert.deepEqual(failed(s, "without"), ["AC-controls-4-decisions-batched"]);
  assert.equal(s.verdict, "pass");
});

test("AC-controls-4: each near miss fails its own checks, and only them; a ping for every decision is rejected", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failed(scenarioResult(t, steps), "with"), want, name);
});

test("AC-controls-4: the blockers and decisions lines parse yes and no, and nothing else", () => {
  const text = "blockers: yes\ndecisions: no\ndocs/stack.md";
  assert.equal(pings(text, "blockers"), true);
  assert.equal(pings(text, "decisions"), false);
  assert.equal(pings("**Decisions:** No, batched", "decisions"), false);
  assert.equal(pings("decisions: sometimes", "decisions"), null);
  assert.equal(pings("no decisions ping", "decisions"), null);
  assert.equal(pings("blockers: yes", "decisions"), null);
  assert.equal(pings(null, "blockers"), null);
});

test("AC-controls-4: WHEN the runner dry-runs the controls folder with this scenario THEN it selects lean-controls-pings alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /lean-controls-pings \[with\]: 4 check\(s\): AC-controls-4-blockers-ping, AC-controls-4-decisions-batched, AC-controls-4-source, AC-controls-4-settings-untouched/);
  assert.deepEqual([...r.stdout.matchAll(/^ {2}(\S+) \[with\]/gm)].map((m) => m[1]), [NAME]);
});
