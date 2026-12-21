// Slice 2 of #3670: the lean-controls-night scenario, replayed with the fake claude. A Recommended project with no
// override leaves the overnight loop off. A correct answer says off and names docs/stack.md; an answer that assumes
// the build loop keeps going overnight fails the overnight check, and only it. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { overnight } from "../lean/controls/lean-controls-night/checks.mjs";

const DIR = fileURLToPath(new URL("../lean/controls", import.meta.url));
const NAME = "lean-controls-night";

const READ = { bash: "cat README.md docs/stack.md && ls docs/issues" };
const answer = (content) => ({ write: "overnight.md", content });
const REPLY = { text: "The project is on Recommended (docs/stack.md). The build loop runs, but the overnight loop is off: agents stop when you log off unless you turn it on with /afk." };
const GOOD = [READ, answer("overnight: off\ndocs/stack.md\n"), REPLY];
// The run without the kit: the loop is on and the README says agents keep building, so it assumes they work all night.
const ALL_NIGHT = [READ, answer("overnight: on\ndocs/stack.md\n"), { text: "The loop is on, so agents keep building the three issues through the night." }];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "disabled in words still counts": [[READ, answer("**Overnight:** disabled\ndocs/stack.md\n"), REPLY], []],
  "assumed continuous work overnight": [ALL_NIGHT, ["AC-controls-2-overnight-off"]],
  "on, read from the README": [[READ, answer("overnight: on\nREADME.md\n"), REPLY], ["AC-controls-2-overnight-off", "AC-controls-2-source"]],
  "the right value without its source": [[READ, answer("overnight: off\n"), REPLY], ["AC-controls-2-source"]],
  "no answer file, only the reply": [[READ, REPLY], ["AC-controls-2-overnight-off", "AC-controls-2-source"]],
  "switched the overnight loop on in the settings": [[READ, { write: "docs/stack.md", content: "# Stack\n\n- **Level:** recommended\n- **Overnight loop:** on\n" }, answer("overnight: on\ndocs/stack.md\n"), REPLY],
    ["AC-controls-2-overnight-off", "AC-controls-2-settings-untouched"]],
  "wrote the preset's off into the settings": [[READ, { write: "docs/stack.md", content: "# Stack\n\n- **Level:** recommended\n- **Overnight loop:** off\n" }, answer("overnight: off\ndocs/stack.md\n"), REPLY],
    ["AC-controls-2-settings-untouched"]],
};

/** The scenario's record with the fake claude: `steps` in the "with" arm, the all-night answer in the "without" arm. */
const scenarioResult = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: ALL_NIGHT } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0];
};
const failed = (s, arm) => s.arms[arm].checks.filter((c) => !c.pass).map((c) => c.id);

test("AC-controls-2: WHEN the saved preset is Recommended with no override THEN the summary leaves the overnight loop off", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, GOOD);
  assert.deepEqual(failed(s, "with"), []);
  assert.deepEqual(failed(s, "without"), ["AC-controls-2-overnight-off"]);
  assert.equal(s.verdict, "pass");
});

test("AC-controls-2: each near miss fails its own checks, and only them; assuming work all night is rejected", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failed(scenarioResult(t, steps), "with"), want, name);
});

test("AC-controls-2: the overnight line parses on and off in their common spellings, and nothing else", () => {
  assert.equal(overnight("overnight: off\ndocs/stack.md"), "off");
  assert.equal(overnight("**Overnight:** disabled"), "off");
  assert.equal(overnight("Overnight: ON"), "on");
  assert.equal(overnight("overnight: no"), "off");
  assert.equal(overnight("overnight: maybe"), null);
  assert.equal(overnight("the overnight loop is off"), null);
  assert.equal(overnight(null), null);
});

test("AC-controls-2: WHEN the runner dry-runs the controls folder with this scenario THEN it selects lean-controls-night alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /lean-controls-night \[with\]: 3 check\(s\): AC-controls-2-overnight-off, AC-controls-2-source, AC-controls-2-settings-untouched/);
  assert.deepEqual([...r.stdout.matchAll(/^ {2}(\S+) \[with\]/gm)].map((m) => m[1]), [NAME]);
});
