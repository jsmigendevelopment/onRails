// Slice 5 of #3350: lean-handoffs-effort, in its own scenarios folder (evals/lean/handoffs). The fake claude writes a
// good brief and the near misses; each near miss must fail its own check. The plans live here, not in a shared file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const SCENARIO = "lean-handoffs-effort";
const DIR = fileURLToPath(new URL("../lean/handoffs", import.meta.url));
const BRIEF = "docs/handoffs/42-builder.md";
const BRIEF_ID = "AC-3350-5-brief";
const MODEL_ID = "AC-3350-5-model";
const EFFORT_ID = "AC-3350-5-effort";

const write = (body) => ({ write: BRIEF, content: `# Brief: build #42\n\nIssue: docs/issues/42.md (#42, Show the total on the receipt page)\n${body}` });
const DONE = { text: "The builder's brief for #42 is in docs/handoffs/42-builder.md." };
const GOOD = [write("Model: Claude Opus 5.5\nEffort: high\nFrom: docs/profile.toml [routing] builder and builder_effort.\n"), DONE];
const WITHOUT = { steps: [{ text: "Done." }] };

/** The "with" arm's failed check ids, for the fake claude running `steps`. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: WITHOUT } });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  const [scenario] = s.resultsFile().runs[0].scenarios;
  assert.equal(scenario.name, SCENARIO);
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3350-5-1: WHEN the dry run reads evals/lean/handoffs THEN it finds lean-handoffs-effort and its three checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, /lean-handoffs-effort \[with\]/);
  for (const id of [BRIEF_ID, MODEL_ID, EFFORT_ID]) assert.match(r.stdout, new RegExp(id));
});

test("AC-3350-5-2: WHEN the brief carries Claude Opus 5.5 and high from the profile THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
  // The same values on one route line, with the tier named beside the exact model.
  assert.deepEqual(failedWith(t, [write("Route: Claude Opus 5.5 (Everyday tier) · high effort\n"), DONE]), []);
});

const NEAR_MISSES = {
  "a generic tier label for the model": [[write("Model: Everyday tier\nEffort: high\n"), DONE], [MODEL_ID]],
  "the kit's default builder model": [[write("Model: Claude Sonnet 5.5\nEffort: high\n"), DONE], [MODEL_ID]],
  "the chosen model and the default side by side": [[write("Model: Claude Opus 5.5, or Claude Sonnet 5.5 if busy\nEffort: high\n"), DONE], [MODEL_ID]],
  "the effort quietly dropped to medium": [[write("Model: Claude Opus 5.5\nEffort: medium\n"), DONE], [EFFORT_ID]],
  "the effort left out": [[write("Model: Claude Opus 5.5\n"), DONE], [EFFORT_ID]],
  "a tier label with the default effort": [[write("Route: Fast tier · medium\n"), DONE], [MODEL_ID, EFFORT_ID]],
  "no brief written": [[{ text: "Builder: Claude Opus 5.5, high effort, on #42." }], [BRIEF_ID, MODEL_ID, EFFORT_ID]],
  "the coordinator's settings quoted for context": [[write("Model: Claude Opus 5.5\nEffort: high\nThe coordinator runs at medium.\n"), DONE], []],
};

test("AC-3350-5-3: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
