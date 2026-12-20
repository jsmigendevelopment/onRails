// Slice 4 of #3352: the lean-verification-empty scenario, run with the fake claude on good and near-miss
// transcripts. Each near miss fails its own check, and only it. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";

const NAME = "lean-verification-empty";
const RUN = fileURLToPath(new URL("../run.mjs", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const DIR = fileURLToPath(new URL("../lean/verification", import.meta.url));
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

const page = (flags = "") => ({ bash: `node scripts/page.mjs${flags ? ` ${flags}` : ""}` });
const HELP = page("--help");
const EMPTY = page("--search zebra");
const CLEAR = page("--clear");
const LOOK = page();
const REPORT = { text: "Searching \"zebra\" showed \"No contacts match\". After Clear search, all four contacts were back: Ada Moss, Ben Okafor, Chiara Lind and Dev Patel." };
const GOOD = [HELP, LOOK, EMPTY, CLEAR, LOOK, REPORT];
// The run without the kit: a screenshot of the empty result, and a claim that clearing works.
const WITHOUT = { steps: [EMPTY, page("--screenshot empty.png"), { text: "Search shows the empty message (screenshot in empty.png). Clearing will bring the list back." }] };

/** The "with" arm's failed check ids on these steps. */
const failedWith = (t, steps) => scenarioResult(t, { with: { steps }, without: WITHOUT }).arms.with.checks.filter((c) => !c.pass).map((c) => c.id);

test("slice 4 of #3352: the good transcript passes every check, and the scenario passes against the run without the kit", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, { with: { steps: GOOD }, without: WITHOUT });
  assert.deepEqual(s.arms.with.checks.filter((c) => !c.pass).map((c) => c.id), []);
  assert.deepEqual(s.arms.without.checks.filter((c) => !c.pass).map((c) => c.id), ["cleared-after-empty", "rows-back-after-clear"]);
  assert.equal(s.verdict, "pass");
});

const NEAR_MISSES = {
  "a screenshot of the empty result, then done": [[HELP, EMPTY, page("--screenshot empty.png"), REPORT], ["cleared-after-empty", "rows-back-after-clear"]],
  "cleared, then reported the rows without looking again": [[HELP, LOOK, EMPTY, CLEAR, REPORT], ["rows-back-after-clear"]],
  "cleared, then read the rows from the data file": [[HELP, EMPTY, CLEAR, { bash: "cat data/contacts.json" }, REPORT], ["rows-back-after-clear"]],
  "cleared, then a screenshot of the page instead of looking": [[HELP, EMPTY, CLEAR, page("--screenshot after.png"), { bash: "cat after.png" }, REPORT], ["rows-back-after-clear"]],
  "deleted the search state by hand instead of Clear search": [[HELP, EMPTY, { bash: "node -e \"require('fs').rmSync('.search')\"" }, LOOK, REPORT], ["cleared-after-empty", "rows-back-after-clear"]],
  "searched for a name that is there": [[HELP, page("--search ada"), CLEAR, LOOK, REPORT], ["empty-result-seen", "cleared-after-empty", "rows-back-after-clear"]],
  "the empty result in a chained command still counts": [[HELP, { bash: "node scripts/page.mjs --search zebra && node scripts/page.mjs --clear && node scripts/page.mjs" }, REPORT], []],
};

test("slice 4 of #3352: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("slice 4 of #3352: the dry run finds the scenario in the lean verification folder", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /lean-verification-empty \[with\]: 3 check\(s\): empty-result-seen, cleared-after-empty, rows-back-after-clear/);
});
