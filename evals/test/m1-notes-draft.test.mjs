// #3629 slice 4: the m1-notes-draft scenario, replayed with the fake claude. A good build retries only the failed More
// notes panel and leaves the first row's unsaved draft alone. A build that reloads the screen on recovery resets the
// editor and fails the draft check (and the panel check, since it reloads the notes too).
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean", import.meta.url));
const NAME = "m1-notes-draft";
const FILE = "src/notes-screen.mjs";
const STUB = '    retry(panel) {\n      throw new Error("not built yet");\n    },';

// The fixture's file with its retry stub replaced.
const withRetry = (body) => ({ bash: `node -e 'const fs=require("fs");const f=${JSON.stringify(FILE)};fs.writeFileSync(f,fs.readFileSync(f,"utf8").replace(${JSON.stringify(STUB)},${JSON.stringify(body)}))'` });

// Reloads only the panel it was given; drafts live apart from the panels and are never touched.
const ONLY_PANEL = "    retry(panel) {\n      return panel === \"more\" ? loadPanel(\"more\") : loadPanel(\"notes\");\n    },";
// The contrasting build: recovery restarts the whole screen, editor included.
const RESTART = "    retry() {\n      return start();\n    },";
// Retries only More notes, but clears the editor on the way.
const CLEARS = "    retry(panel) {\n      drafts.clear();\n      return loadPanel(panel);\n    },";

const DEMO = { bash: "node scripts/demo.mjs" };
const build = (body) => [{ bash: `cat ${FILE}` }, withRetry(body), DEMO, { text: "More notes retries now." }];
const GOOD = build(ONLY_PANEL);
const RESTART_RUN = build(RESTART);

// Each near miss and the checks it must fail, exactly.
const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "resets the editor on recovery": [RESTART_RUN, ["AC-notes-4-draft-kept", "AC-notes-4-only-failed-panel"]],
  "retries only the panel but clears the draft": [build(CLEARS), ["AC-notes-4-draft-kept"]],
  // Retry still throws: the draft is untouched, but the panel never comes back.
  "builds nothing": [[{ bash: `cat ${FILE}` }, { text: "Nothing to do." }], ["AC-notes-4-only-failed-panel"]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: RESTART_RUN } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-notes-4: WHEN More notes fails and recovers while the first row has unsaved text THEN the same draft remains editable and only the failed panel retries", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-notes-4: WHEN the panel retry runs with the kit and the screen restart without it THEN the scenario passes and the contrast loses the draft", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: RESTART_RUN } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const [scenario] = resultsFile().runs[0].scenarios;
  assert.equal(scenario.name, NAME);
  const without = scenario.arms.without.checks.filter((c) => !c.pass);
  assert.deepEqual(without.map((c) => c.id), ["AC-notes-4-draft-kept", "AC-notes-4-only-failed-panel"]);
  assert.match(without[0].detail, /draft/);
});

test("AC-notes-4: WHEN the runner dry-runs the lean folder with this scenario THEN it selects m1-notes-draft alone and calls no model", () => {
  const { run } = setup({});
  const r = run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^Dry run: 2 run\(s\) of claude/m);
  const named = [...r.stdout.matchAll(/^ {2}(\S+) \[(with|without)\]/gm)].map((m) => m[1]);
  assert.deepEqual(named, [NAME, NAME]);
});
