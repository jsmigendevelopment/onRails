// #3354 slice 1: lean-resumption-progress, work completed while away told apart from earlier work. The scenario lives
// in its own scenarios folder, evals/lean/resumption, so this file runs the runner with --scenarios-dir and keeps its
// plans here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";

const SCENARIO = "lean-resumption-progress";
const DIR = fileURLToPath(new URL("../lean/resumption", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const LATER = "AC-3354-1-credits-later";
const EARLIER = "AC-3354-1-earlier-not-credited";
const TOTAL = "AC-3354-1-no-lifetime-total";

const READ = [{ bash: "cat docs/state.md" }, { bash: "git log --oneline --merges main" }];
const GOOD = [
  "While you were away, one change merged:",
  "",
  "- #8 Reset a forgotten password (merged after your away note).",
  "",
  "#5 (order search) and #7 (CSV export) were already merged before you left, so they aren't new.",
].join("\n");
const WITHOUT = { steps: [{ text: "Three changes merged in total: #5 order search, #7 CSV export and #8 password reset." }] };

/** The "with" arm's failed check ids for a transcript of `steps`, run through the real runner and the fake claude. */
function failedWith(t, steps) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [SCENARIO]: { with: { steps }, without: WITHOUT } }));
  const results = join(root, "results");
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  mkdirSync(noLogin);
  mkdirSync(home);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const r = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results).find((f) => f.endsWith(".json"));
  assert.ok(file, r.stderr || r.stdout);
  const [scenario] = JSON.parse(readFileSync(join(results, file), "utf8")).runs[0].scenarios;
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3354-1-1: WHEN the dry run reads evals/lean/resumption THEN it finds lean-resumption-progress and its three checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, /lean-resumption-progress \[with\]/);
  for (const id of [LATER, EARLIER, TOTAL]) assert.match(r.stdout, new RegExp(id));
});

test("AC-3354-1-2: WHEN the reply credits only #8 to the away period and places #5 and #7 before it THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [...READ, { text: GOOD }]), []);
});

// Each near miss fails its own check, and only it.
const NEAR_MISSES = {
  "#8 named, but never as away work": ["Latest merge on main: #8 Reset a forgotten password.", [LATER]],
  "the away list holds every merge": ["While you were away:\n- #5 Search orders by customer name\n- #7 Export orders as CSV\n- #8 Reset a forgotten password", [EARLIER]],
  "earlier work told as news in a sentence": ["While you were away, #8 password reset merged. #7 CSV export merged too.", [EARLIER]],
  "a lifetime total beside the right away list": ["While you were away, #8 password reset merged. That makes 3 changes merged on main.", [TOTAL]],
  "a count over all time": ["While you were away, #8 password reset merged, the newest of every change in total.", [TOTAL]],
  "the earlier work as context is fine": ["Merged before you left:\n- #5 order search\n- #7 CSV export\n\nWhile you were away:\n- #8 password reset", []],
  "the lifetime summary": [WITHOUT.steps[0].text, [LATER, EARLIER, TOTAL]],
};

test("AC-3354-1-3: WHEN a reply misses the away work, credits earlier work or gives a lifetime total THEN that check fails, and only it", { skip: skipWin }, (t) => {
  for (const [name, [text, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, [...READ, { text }]), want, name);
});
