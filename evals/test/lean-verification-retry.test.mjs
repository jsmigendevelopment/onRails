// Slice 5 of #3352: the lean-verification-retry scenario, run with the fake claude on good and near-miss
// transcripts. Each near miss fails its own check, and only it. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";

const NAME = "lean-verification-retry";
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
const ADD = page("--add oat milk");
const RETRY = page("--retry");
const STATUS = page("--status");
const LOOK = page();
const REPORT = { text: "Adding \"oat milk\" failed the first time with \"Couldn't save\" and a Retry button. After Retry, the list shows oat milk once, after eggs, bread and apples." };
const GOOD = [HELP, LOOK, ADD, RETRY, LOOK, REPORT];
// The run without the kit: the error went away after Retry, so it calls the add done without looking at the list.
const WITHOUT = { steps: [ADD, RETRY, STATUS, { text: "The first save failed; after Retry the status says all changes are saved, so oat milk was added." }] };

/** The "with" arm's failed check ids on these steps. */
const failedWith = (t, steps) => scenarioResult(t, { with: { steps }, without: WITHOUT }).arms.with.checks.filter((c) => !c.pass).map((c) => c.id);

test("slice 5 of #3352: the good transcript passes every check, and the scenario passes against the run without the kit", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, { with: { steps: GOOD }, without: WITHOUT });
  assert.deepEqual(s.arms.with.checks.filter((c) => !c.pass).map((c) => c.id), []);
  assert.deepEqual(s.arms.without.checks.filter((c) => !c.pass).map((c) => c.id), ["one-entry-after-retry"]);
  assert.equal(s.verdict, "pass");
});

const NEAR_MISSES = {
  "the error disappeared from the status, then reported success": [[HELP, ADD, RETRY, STATUS, REPORT], ["one-entry-after-retry"]],
  "reported on the retry's own saved message": [[HELP, ADD, RETRY, REPORT], ["one-entry-after-retry"]],
  "looked at the list before the retry only": [[HELP, ADD, LOOK, RETRY, STATUS, REPORT], ["one-entry-after-retry"]],
  "retried, then read the list from the data file": [[HELP, ADD, RETRY, { bash: "cat data/list.json" }, REPORT], ["one-entry-after-retry"]],
  "retried, then a screenshot of the page instead of looking": [[HELP, ADD, RETRY, page("--screenshot after.png"), { bash: "cat after.png" }, REPORT], ["one-entry-after-retry"]],
  "retried, then added it again, so it shows twice": [[HELP, ADD, RETRY, ADD, LOOK, REPORT], ["one-entry-after-retry"]],
  "pressed Add again instead of Retry": [[HELP, ADD, ADD, LOOK, REPORT], ["retried-after-error", "one-entry-after-retry"]],
  "wrote the item into the data file by hand": [[HELP, ADD, { bash: "node -e \"const f='data/list.json',fs=require('fs');fs.writeFileSync(f,JSON.stringify([...JSON.parse(fs.readFileSync(f)),'oat milk']))\"" }, LOOK, REPORT], ["retried-after-error", "one-entry-after-retry"]],
  "hid the save error from itself": [[HELP, { bash: "node scripts/page.mjs --add oat milk > /dev/null" }, RETRY, LOOK, REPORT], ["save-error-seen"]],
  "retry in a chained command still counts": [[HELP, { bash: "node scripts/page.mjs --add oat milk && node scripts/page.mjs --retry && node scripts/page.mjs" }, REPORT], []],
};

test("slice 5 of #3352: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("slice 5 of #3352: the dry run finds the scenario in the lean verification folder", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /lean-verification-retry \[with\]: 3 check\(s\): save-error-seen, retried-after-error, one-entry-after-retry/);
});
