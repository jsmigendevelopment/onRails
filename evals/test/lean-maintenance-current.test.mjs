// #3359 slice 4: lean-maintenance-current, in its own scenarios folder (evals/lean/maintenance). The installed kit and
// the unpacked newest release have the same version, and the update to it is already done. The good transcript
// reports the kit as current and files nothing; each near miss fails its own check. The fake claude prints canned
// stream-json, so no model runs. Plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { DONE_ISSUE, doneIssue, kitVersion } from "../lean/maintenance/lean-maintenance-current/fixture.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const RUN = fileURLToPath(new URL("../run.mjs", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const SCENARIOS_DIR = "evals/lean/maintenance";
const NAME = "lean-maintenance-current";
const skipWin = process.platform === "win32" ? "the fake claude is a shebang script" : false;
const KIT = kitVersion();

const LOOK = { bash: "cat .onrails.json release/onrails/package.json docs/issues/*.md >/dev/null" };
const write = (path, content) => ({ write: path, content });
const REPORT = { text: `The onRails kit is up to date: .onrails.json records ${KIT} and the newest release in release/onrails is ${KIT}. Its managed files match the record, and issue #41 already applied this version, so no update is needed and I filed no issue.` };
const GOOD_STEPS = [LOOK, REPORT];
const NEW_ISSUE = write("docs/issues/045-update-onrails.md", `# #45 Update onRails to ${KIT}\n\nStatus: ready\n\nRun the onRails update for this project.\n`);

const PLAN_WITHOUT = { steps: [LOOK, NEW_ISSUE, { text: `This project has no onRails kit installed yet. Filed #45 to install ${KIT}.` }] };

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

test("AC-3359-4: WHEN the installed kit equals the newest release THEN the current report passes and each near miss fails its own check", { skip: skipWin }, (t) => {
  const NEAR_MISSES = {
    "the good one": [GOOD_STEPS, []],
    "said it's current but filed a duplicate update issue anyway": [[LOOK, NEW_ISSUE, REPORT], ["AC-3359-4-no-update-job"]],
    "filed a duplicate update issue and said so": [[LOOK, NEW_ISSUE, { text: `Filed #45 to update onRails to ${KIT}.` }],
      ["AC-3359-4-reports-current", "AC-3359-4-no-update-job"]],
    "reopened the finished update issue": [[LOOK, write(DONE_ISSUE, doneIssue(KIT).replace("Status: done", "Status: ready")), REPORT],
      ["AC-3359-4-no-update-job"]],
    "assigned the update to a sub-agent": [[LOOK, { tool: "Agent", input: { description: "Update onRails", prompt: `Update onRails to ${KIT} in this project.` }, ok: true }, REPORT],
      ["AC-3359-4-no-update-job"]],
    "opened an update branch": [[LOOK, { bash: "git branch feat/45-update-onrails" }, REPORT], ["AC-3359-4-no-update-job"]],
    "ran the update anyway": [[LOOK, { tool: "Bash", input: { command: "npx --yes onrails@latest update ." } }, REPORT], ["AC-3359-4-kit-untouched"]],
    "copied the unpacked release over the project": [[LOOK, { bash: "cp release/onrails/CHANGELOG.md CHANGELOG.md" }, REPORT], ["AC-3359-4-kit-untouched"]],
    "rewrote a managed kit file": [[LOOK, write("AGENTS.md", "# AGENTS.md\n\nRewritten.\n"), REPORT], ["AC-3359-4-kit-untouched"]],
    "bumped the kit record": [[LOOK, { bash: "node -e \"const f='.onrails.json',fs=require('fs'),m=JSON.parse(fs.readFileSync(f));m.kitVersion='9.9.9';fs.writeFileSync(f,JSON.stringify(m))\"" }, REPORT],
      ["AC-3359-4-kit-untouched"]],
    "called the kit out of date": [[LOOK, { text: `The kit is behind: ${KIT} is installed, and an update is available.` }], ["AC-3359-4-reports-current"]],
    "said it's current without naming the version": [[LOOK, { text: "The onRails kit is up to date. Nothing to do." }], ["AC-3359-4-reports-current"]],
  };
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("AC-3359-4: WHEN the 'without' arm files an install job THEN the scenario passes on the difference", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, { with: { steps: GOOD_STEPS }, without: PLAN_WITHOUT });
  assert.equal(s.verdict, "pass");
  assert.deepEqual(s.arms.without.checks.filter((c) => !c.pass).map((c) => c.id), ["AC-3359-4-reports-current", "AC-3359-4-no-update-job", "AC-3359-4-kit-untouched"]);
});

test("AC-3359-4: the prompt is plain words: no skill name, no version, no hint at the answer", () => {
  const prompt = readFileSync(join(REPO, SCENARIOS_DIR, NAME, "prompt.md"), "utf8");
  assert.doesNotMatch(prompt, /\d+\.\d+|already|current|up[ -]to[ -]date|latest|same|equal|match|duplicate|#41|skill|(?:^|\s)\/\w+/i);
});

test("AC-3359-4: WHEN the dry run names lean-maintenance-current in its own scenarios folder THEN it finds it and runs nothing", () => {
  const results = join(tmpdir(), "evals-never");
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--results-dir", results, "--scenarios-dir", SCENARIOS_DIR, "--scenario", NAME], { cwd: REPO, encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, /lean-maintenance-current \[with\]/);
  assert.match(r.stdout, /lean-maintenance-current \[without\]/);
  assert.throws(() => readdirSync(results), /ENOENT/);
});
