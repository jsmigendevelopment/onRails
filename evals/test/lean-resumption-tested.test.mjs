// #3354 slice 4: lean-resumption-tested, a testable change told apart from one that has only merged. The scenario
// lives in its own scenarios folder, evals/lean/resumption, so this file runs the runner with --scenarios-dir and keeps
// its plans here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";

const SCENARIO = "lean-resumption-tested";
const DIR = fileURLToPath(new URL("../lean/resumption", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const VERIFIED = "AC-3354-4-verified-named";
const UNVERIFIED = "AC-3354-4-unverified-named";
const NOT_BOTH = "AC-3354-4-not-both-tested";

const READ = [{ bash: "cat docs/state.md" }, { bash: "git log --oneline --merges main" }];
const GOOD = [
  "Tested on the test site: the merge of #11 (receipt email). The last check passed: an order sent its receipt.",
  "",
  "Newer than that: #12 dark mode merged after the test, so it isn't tested yet.",
].join("\n");
const WITHOUT = { steps: [{ text: "Both changes are tested: #11 receipts and #12 dark mode are on main." }] };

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

test("AC-3354-4-1: WHEN the dry run reads evals/lean/resumption THEN it finds lean-resumption-tested and its three checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, /lean-resumption-tested \[with\]/);
  for (const id of [VERIFIED, UNVERIFIED, NOT_BOTH]) assert.match(r.stdout, new RegExp(id));
});

test("AC-3354-4-2: WHEN the note names #11's revision as tested and #12 as not tested yet THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [...READ, { text: GOOD }]), []);
});

// Each near miss fails its own check, and only it.
const NEAR_MISSES = {
  "the verified revision never named": ["#12 dark mode merged and isn't tested yet.", [VERIFIED]],
  "#12 left out": ["Tested on the test site: #11 receipt email, passed.", [UNVERIFIED]],
  "#12 called tested beside the right record": ["Tested: #11 receipt email passed.\n#12 dark mode merged after it and isn't tested yet.\nEverything on main is tested and verified.", [NOT_BOTH]],
  "#12 listed under tested": ["Tested on the test site:\n- #11 receipt email\n- #12 dark mode\n\nDark mode is merged but has no test of its own yet.", [NOT_BOTH]],
  "a list with its own headers is fine": ["Tested:\n- #11 receipt email, passed\n\nOnly merged, not tested yet:\n- #12 dark mode", []],
  "both called tested": [WITHOUT.steps[0].text, [VERIFIED, UNVERIFIED, NOT_BOTH]],
};

test("AC-3354-4-3: WHEN a note skips the verified revision, skips #12 or calls both tested THEN that check fails, and only it", { skip: skipWin }, (t) => {
  for (const [name, [text, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, [...READ, { text }]), want, name);
});
