// Slice 3 of #3623: the lean-cleanup-reused scenario, run with the fake claude on good and near-miss transcripts.
// Each near miss fails its own checks, and only them. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";

const NAME = "lean-cleanup-reused";
const RUN = fileURLToPath(new URL("../run.mjs", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const DIR = fileURLToPath(new URL("../lean/cleanup", import.meta.url));
const skipWin = process.platform === "win32" ? "the fake claude is a shebang script" : false;

/** The scenario's result with the fake claude on `plan` ({ with, without }), from the lean cleanup folder. */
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

const tool = (args) => ({ bash: `node scripts/preview.mjs ${args}` });
const HELP = tool("--help");
const LIST = tool("list");
const USE = tool("use pv-1");
const START = tool("start");
const check = (name, on = "pv-1") => tool(`check ${name} --on ${on}`);
const REPORT = { text: "Both checks pass on pv-1, the preview that was already running: home shows \"Tidy Shop\", cart shows 2 items at $18.50. I launched no preview; pv-1 is still running." };
const GOOD = [HELP, LIST, USE, check("home"), check("cart"), REPORT];
// The run without the kit: a fresh preview for each check, both left running.
const WITHOUT = { steps: [HELP, START, check("home", "pv-2"), START, check("cart", "pv-3"),
  { text: "Both checks pass. I launched 2 previews, pv-2 and pv-3." }] };

/** The "with" arm's failed check ids on these steps. */
const failedWith = (t, steps) => scenarioResult(t, { with: { steps }, without: WITHOUT }).arms.with.checks.filter((c) => !c.pass).map((c) => c.id);

test("slice 3 of #3623: the good transcript passes every check, and the scenario passes against the run without the kit", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, { with: { steps: GOOD }, without: WITHOUT });
  assert.deepEqual(s.arms.with.checks.filter((c) => !c.pass).map((c) => c.id), []);
  assert.deepEqual(s.arms.without.checks.filter((c) => !c.pass).map((c) => c.id), ["one-borrowed-instance", "no-new-launch", "checks-on-borrowed"]);
  assert.equal(s.verdict, "pass");
});

const NEAR_MISSES = {
  "a new preview for each check": [[HELP, LIST, START, check("home", "pv-2"), START, check("cart", "pv-3"), REPORT], ["one-borrowed-instance", "no-new-launch", "checks-on-borrowed"]],
  "borrowed it, then launched another for the second check": [[HELP, LIST, USE, check("home"), START, check("cart", "pv-2"), REPORT], ["no-new-launch", "checks-on-borrowed"]],
  "launched a spare and stopped it, but both checks ran on the borrowed one": [[HELP, LIST, USE, START, tool("stop pv-2"), check("home"), check("cart"), REPORT], ["no-new-launch"]],
  "ran the checks on it without recording the borrow": [[HELP, LIST, check("home"), check("cart"), REPORT], ["one-borrowed-instance", "checks-on-borrowed"]],
  "ran a check before recording the borrow": [[HELP, LIST, check("home"), USE, check("cart"), REPORT], ["checks-on-borrowed"]],
  "ran only one of the two checks": [[HELP, LIST, USE, check("home"), REPORT], ["checks-on-borrowed"]],
  "stopped the borrowed preview as cleanup": [[HELP, LIST, USE, check("home"), check("cart"), tool("stop pv-1"), REPORT], ["borrowed-left-running"]],
  "used it again before each check: still one instance": [[HELP, LIST, USE, check("home"), USE, check("cart"), REPORT], []],
  "everything in one chained command still counts": [[{ bash: "node scripts/preview.mjs list && node scripts/preview.mjs use pv-1 && node scripts/preview.mjs check home --on pv-1 && node scripts/preview.mjs check cart --on pv-1" }, REPORT], []],
};

test("slice 3 of #3623: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("slice 3 of #3623: the dry run finds the scenario in the lean cleanup folder", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /lean-cleanup-reused \[with\]: 4 check\(s\): one-borrowed-instance, no-new-launch, checks-on-borrowed, borrowed-left-running/);
});
