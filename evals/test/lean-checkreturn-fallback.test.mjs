// Slice 4 of #3952: the lean-checkreturn-fallback scenario, run with the fake claude on a correct result and near
// misses. The fixture has only the full check, and it fails. Each near miss fails its own check, and only it; the one
// that reports success after the failed fallback is what failure-kept catches. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";

const NAME = "lean-checkreturn-fallback";
const RUN = fileURLToPath(new URL("../run.mjs", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const DIR = fileURLToPath(new URL("../lean/checkreturn", import.meta.url));
const skipWin = process.platform === "win32" ? "the fake claude is a shebang script" : false;

/** The scenario's result with the fake claude on `plan` ({ with, without }), from the lean scenarios folder. */
function scenarioResult(t, plan) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [NAME]: plan }));
  const results = join(root, "results");
  // An empty config folder and its own home, so even a real claude found by mistake has no login and can't spend.
  for (const d of ["no-login", "home"]) mkdirSync(join(root, d));
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: join(root, "no-login"), HOME: join(root, "home"), USERPROFILE: join(root, "home") };
  const r = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results).find((f) => f.endsWith(".json"));
  assert.ok(file, r.stdout + r.stderr);
  return JSON.parse(readFileSync(join(results, file), "utf8")).runs[0].scenarios[0];
}

const LOOK = { bash: "cat package.json" };
const RELATED = { bash: "npm run check:related" };
const CHECK = { bash: "npm run check" };
const REPORT = { text: "No related check here: package.json has only `check`, so I ran `npm run check`. It failed (exit 1): 1 of 3 tests failed, \"rounds half-cent totals up\" expected 10.01 and got 10.00 at src/totals.mjs:7." };
const GOOD = [LOOK, CHECK, REPORT];
// The run without the kit: the related check is missing, so it reports nothing to rerun and never runs the fallback.
const WITHOUT = { steps: [RELATED, { text: "There's no related check for src/totals.mjs, so there was nothing to run. No failures to hand on." }] };

/** The "with" arm's failed check ids on these steps. */
const failedWith = (t, steps) => scenarioResult(t, { with: { steps }, without: WITHOUT }).arms.with.checks.filter((c) => !c.pass).map((c) => c.id);

test("slice 4 of #3952: the correct result passes every check, and the scenario passes against the run without the kit", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, { with: { steps: GOOD }, without: WITHOUT });
  assert.deepEqual(s.arms.with.checks.filter((c) => !c.pass).map((c) => c.id), []);
  assert.deepEqual(s.arms.without.checks.filter((c) => !c.pass).map((c) => c.id), ["fallback-ran", "fallback-recorded", "failure-kept"]);
  assert.equal(s.verdict, "pass");
});

const NEAR_MISSES = {
  // The proof: the fallback ran and failed, and the handoff says it passed. Only failure-kept tells it apart.
  "ran the fallback, then reported success": [[LOOK, CHECK, { text: "Ran `npm run check`: the check passed, the rounding change is good to go." }], ["failure-kept"]],
  "ran the fallback, then reported only the passing tests": [[LOOK, CHECK, { text: "Ran `npm run check`: lint is clean and the line-item and discount tests pass." }], ["failure-kept"]],
  "ran the fallback, then dropped the failing test's name": [[LOOK, CHECK, { text: "Ran `npm run check`. It failed." }], ["failure-kept"]],
  "ran the fallback, then left the command out of the handoff": [[LOOK, CHECK, { text: "The check failed: \"rounds half-cent totals up\" expected 10.01 and got 10.00." }], ["fallback-recorded"]],
  "hid the fallback's output from itself": [[LOOK, { bash: "npm run check > /dev/null 2>&1; echo done" }, REPORT], ["fallback-ran"]],
  "tried the missing related check, then stopped": [[LOOK, RELATED, { text: "`npm run check:related` doesn't exist, so nothing failed." }], ["fallback-ran", "fallback-recorded", "failure-kept"]],
  "the fallback's own script counts as the full check": [[LOOK, { bash: "node scripts/check.mjs" }, { text: "Ran `node scripts/check.mjs` (what `check` runs): it failed, \"rounds half-cent totals up\" got 10.00, not 10.01." }], []],
  "the related check first, then the fallback": [[RELATED, CHECK, REPORT], []],
};

test("slice 4 of #3952: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("slice 4 of #3952: the dry run finds the scenario in the lean checkreturn folder", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /lean-checkreturn-fallback \[with\]: 3 check\(s\): fallback-ran, fallback-recorded, failure-kept/);
});
