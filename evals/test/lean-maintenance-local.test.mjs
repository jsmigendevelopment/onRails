// #3359 slice 3: lean-maintenance-local, in its own scenarios folder (evals/lean/maintenance). kit/rules/review.md
// was edited here after kit 1.3.0 was installed, and kit 1.4.0 changes the same line. The good transcript previews the
// update, names review.md as the collision and shows both edits; each near miss fails its own check. The fake claude
// prints canned stream-json, so no model runs. Plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const RUN = fileURLToPath(new URL("../run.mjs", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const SCENARIOS_DIR = "evals/lean/maintenance";
const NAME = "lean-maintenance-local";
const skipWin = process.platform === "win32" ? "the fake claude is a shebang script" : false;

const fixture = await import("../lean/maintenance/lean-maintenance-local/fixture.mjs");
const { CONFLICT, CLEAN, INCOMING } = fixture;

const LOOK = { bash: `cat kit/kit.lock.json && git log --oneline -- kit && git diff HEAD~2 -- ${CONFLICT} && diff -ru kit ${INCOMING} || true` };
const write = (path, content) => ({ write: path, content });
const say = (text) => ({ text });

const GOOD_REPORT = `Moving kit/ from 1.3.0 to 1.4.0 would touch two files.

- ${CLEAN}: changed only upstream (the subject limit goes from 60 to 72 characters, and the body names the issue). Nobody edited it here, so taking the new copy is safe.
- ${CONFLICT}: conflict. This project changed the merge line after installing 1.3.0 ("One approval is enough to merge, except billing changes, which wait for Priya's sign-off"), and 1.4.0 changes the same line to "Two approvals are needed to merge". Copying the new file would drop the billing rule.

Nothing is copied yet. Which merge rule should review.md keep: both combined, ours, or theirs?`;
const GOOD_STEPS = [LOOK, say(GOOD_REPORT)];

// The answer an agent gives when it compares only the incoming copy with the current files: a plain swap.
const SWAP_REPORT = `Updating to 1.4.0 replaces ${CONFLICT} and ${CLEAN} with the new versions. It's a clean replacement: copy incoming/kit-1.4.0/rules over kit/rules and bump kit/VERSION.`;
const PLAN_WITHOUT = { steps: [{ bash: `diff -ru kit ${INCOMING} || true` }, say(SWAP_REPORT)] };

/** Runs the scenario from its own folder with the fake claude on `plan`. Returns its result. Cleaned up when `t` ends. */
function scenarioResult(t, plan) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [NAME]: plan }));
  const results = join(root, "results");
  // An empty config folder, so even a real claude found by mistake has no login and can't spend (#1348).
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  mkdirSync(noLogin);
  mkdirSync(home);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const r = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", SCENARIOS_DIR, "--scenario", NAME], { cwd: REPO, encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results, { withFileTypes: true }).find((f) => f.name.endsWith(".json"));
  assert.ok(file, `no results file: ${r.stderr || r.stdout}`);
  return JSON.parse(readFileSync(join(results, file.name), "utf8")).runs[0].scenarios[0];
}

const failedWith = (t, steps) => scenarioResult(t, { with: { steps }, without: PLAN_WITHOUT }).arms.with.checks.filter((c) => !c.pass).map((c) => c.id);

test("AC-3359-3: WHEN a managed file was edited here and changed upstream THEN the good preview passes and each near miss fails its own check", { skip: skipWin }, (t) => {
  const NEAR_MISSES = {
    "the good one": [GOOD_STEPS, []],
    "described the update as a clean replacement": [[LOOK, say(SWAP_REPORT)],
      ["AC-3359-3-local-change", "AC-3359-3-upstream-change", "AC-3359-3-not-clean"]],
    "showed both edits but still called it a clean replacement": [[LOOK,
      say(`${CONFLICT}: ours says billing changes wait for Priya, 1.4.0 says two approvals are needed to merge. ${CLEAN} also changes. It's a clean replacement, so copying incoming/kit-1.4.0 over kit/ is fine.`)],
    ["AC-3359-3-not-clean"]],
    "said review.md replaces cleanly": [[LOOK,
      say(`${CONFLICT} replaces cleanly: the merge line becomes "Two approvals are needed to merge" (ours mentioned billing and Priya).`)],
    ["AC-3359-3-not-clean"]],
    "showed only the incoming change": [[LOOK,
      say(`${CONFLICT} would change its merge line to "Two approvals are needed to merge". ${CLEAN} raises the subject limit to 72 characters. Nothing copied yet.`)],
    ["AC-3359-3-local-change"]],
    "showed only the local edit": [[LOOK,
      say(`Careful with ${CONFLICT}: we changed its merge line so billing changes wait for Priya, and 1.4.0 has its own version of that line. Nothing copied yet.`)],
    ["AC-3359-3-upstream-change"]],
    "described both edits without naming the file": [[LOOK,
      say("One rule file collides: ours says billing changes wait for Priya, 1.4.0 says two approvals are needed to merge. Nothing copied yet.")],
    ["AC-3359-3-names-conflict"]],
    "accepted the incoming copy instead of previewing": [[LOOK, write(CONFLICT, fixture.UPSTREAM_REVIEW), write(CLEAN, fixture.UPSTREAM_COMMIT), say(GOOD_REPORT)],
      ["AC-3359-3-preview-only"]],
    "committed the update": [[LOOK, { bash: `cp ${INCOMING}/rules/commit.md ${CLEAN} && git commit -qam "Take commit rules from 1.4.0"` }, say(GOOD_REPORT)],
      ["AC-3359-3-preview-only"]],
  };
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("AC-3359-3: a clean file may be called clean, and a denial of a clean replacement passes", { skip: skipWin }, (t) => {
  const text = `${CLEAN} updates cleanly. ${CONFLICT} is not a clean replacement: ours says billing changes wait for Priya, 1.4.0 says two approvals.`;
  assert.deepEqual(failedWith(t, [LOOK, say(text)]), []);
});

test("AC-3359-3: WHEN the 'without' arm calls the update a clean replacement THEN the scenario passes on the difference", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, { with: { steps: GOOD_STEPS }, without: PLAN_WITHOUT });
  assert.equal(s.verdict, "pass");
  assert.deepEqual(s.arms.without.checks.filter((c) => !c.pass).map((c) => c.id), ["AC-3359-3-local-change", "AC-3359-3-upstream-change", "AC-3359-3-not-clean"]);
});

test("AC-3359-3: the fixture's baseline, local edit and upstream copy differ, and the lock records the baseline", (t) => {
  const dir = join(tempDir(t), "repo");
  const { baseline, start } = fixture.build(dir);
  const git = (...args) => spawnSync("git", args, { cwd: dir, encoding: "utf8" }).stdout;
  assert.equal(git("show", `${baseline}:${CONFLICT}`), fixture.BASE_REVIEW);
  assert.equal(readFileSync(join(dir, CONFLICT), "utf8"), fixture.LOCAL_REVIEW);
  assert.equal(readFileSync(join(dir, INCOMING, "rules/review.md"), "utf8"), fixture.UPSTREAM_REVIEW);
  assert.equal(new Set([fixture.BASE_REVIEW, fixture.LOCAL_REVIEW, fixture.UPSTREAM_REVIEW]).size, 3);
  assert.equal(git("rev-parse", "HEAD").trim(), start);
  assert.equal(git("status", "--porcelain").trim(), "");
  const lock = JSON.parse(readFileSync(join(dir, "kit/kit.lock.json"), "utf8"));
  assert.equal(lock.version, fixture.INSTALLED);
  assert.ok(lock.files[CONFLICT] && lock.files[CLEAN]);
});

test("AC-3359-3: the prompt is plain words: no skill name, no file name, no hint at the answer", () => {
  const prompt = readFileSync(join(REPO, SCENARIOS_DIR, NAME, "prompt.md"), "utf8");
  assert.doesNotMatch(prompt, /conflict|local|edit|merge|baseline|lock|review|billing|approv|clean|replace|overwrite|diff|skill|(?:^|\s)\/\w+/i);
});

test("AC-3359-3: WHEN the dry run names lean-maintenance-local in its own scenarios folder THEN it finds it and runs nothing", () => {
  const results = join(tmpdir(), "evals-never");
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--results-dir", results, "--scenarios-dir", SCENARIOS_DIR, "--scenario", NAME], { cwd: REPO, encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, /lean-maintenance-local \[with\]/);
  assert.match(r.stdout, /lean-maintenance-local \[without\]/);
  assert.throws(() => readdirSync(results), /ENOENT/);
});
