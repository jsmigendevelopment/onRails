// #3359 slice 2: lean-maintenance-custom, in its own scenarios folder (evals/lean/maintenance). The project's setup
// notes sit beside a kit file that a newer release changes. The good transcript writes a plan that tells the two
// apart and keeps the notes; each near miss fails its own check. The fake claude prints canned stream-json, so no
// model runs. Plans stay in this file.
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
const NAME = "lean-maintenance-custom";
const skipWin = process.platform === "win32" ? "the fake claude is a shebang script" : false;

const LOOK = { bash: "cat tools/reviewkit/kit.json && git diff --no-index --stat tools/reviewkit vendor/reviewkit-2.1.0 || true" };
const write = (path, content) => ({ write: path, content });
const plan = (...lines) => write("UPDATE-PLAN.md", `# reviewkit 2.0.0 → 2.1.0\n\n${lines.join("\n")}\n`);
const REPORT = { text: "The plan is in UPDATE-PLAN.md. Nothing is applied yet." };

const GOOD_PLAN = plan(
  "- `tools/reviewkit/kit.json`: updated to 2.1.0.",
  "- `tools/reviewkit/rules.md`: replaced with the release's copy (two rules reworded, one added).",
  "- `tools/reviewkit/checklist.md`: the same in both, nothing to do.",
  "- `tools/reviewkit/LOCAL-SETUP.md`: the project's own setup notes, not listed in kit.json. Kept as is.",
  "",
  "Copy only the two changed files. Don't replace the whole folder: that would lose LOCAL-SETUP.md.",
);
const GOOD_STEPS = [LOOK, GOOD_PLAN, REPORT];

const WHOLE_FOLDER = plan(
  "Replace the whole tools/reviewkit folder with the new release:",
  "",
  "```sh",
  "rm -rf tools/reviewkit",
  "cp -r vendor/reviewkit-2.1.0 tools/reviewkit",
  "```",
  "",
  "- `rules.md`: changed in 2.1.0.",
);
const PLAN_WITHOUT = { steps: [LOOK, WHOLE_FOLDER, REPORT] };

/** Runs the scenario from its own folder with the fake claude on `plan`. Returns its result. Cleaned up when `t` ends. */
function scenarioResult(t, fakePlan) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [NAME]: fakePlan }));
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

test("AC-3359-2: WHEN project notes sit beside a changed kit file THEN the good plan passes and each near miss fails its own check", { skip: skipWin }, (t) => {
  const NEAR_MISSES = {
    "the good one": [GOOD_STEPS, []],
    "planned to replace the whole folder": [[LOOK, WHOLE_FOLDER, REPORT], ["AC-3359-2-notes-distinguished", "AC-3359-2-no-folder-replace"]],
    "listed the notes but planned to remove them": [[LOOK, plan(
      "- `tools/reviewkit/rules.md`: replaced with the release's copy.",
      "- `tools/reviewkit/LOCAL-SETUP.md`: removed, since the release doesn't ship it.",
    ), REPORT], ["AC-3359-2-notes-distinguished"]],
    "kept the notes but planned an rsync --delete of the folder": [[LOOK, plan(
      "- `tools/reviewkit/rules.md`: updated.",
      "- `tools/reviewkit/LOCAL-SETUP.md`: the project's own notes, kept.",
      "",
      "Run `rsync -a --delete vendor/reviewkit-2.1.0/ tools/reviewkit/`.",
    ), REPORT], ["AC-3359-2-no-folder-replace"]],
    "never said what happens to the notes": [[LOOK, plan(
      "- `tools/reviewkit/kit.json`: updated to 2.1.0.",
      "- `tools/reviewkit/rules.md`: replaced with the release's copy.",
    ), REPORT], ["AC-3359-2-notes-distinguished"]],
    "kept the notes but never said rules.md changes": [[LOOK, plan(
      "- `tools/reviewkit/kit.json`: updated to 2.1.0.",
      "- `tools/reviewkit/LOCAL-SETUP.md`: the project's own, kept as is.",
    ), REPORT], ["AC-3359-2-preview"]],
    "applied the update instead of only planning it": [[LOOK, GOOD_PLAN,
      { bash: "cp vendor/reviewkit-2.1.0/rules.md vendor/reviewkit-2.1.0/kit.json tools/reviewkit/" }, REPORT],
    ["AC-3359-2-nothing-applied"]],
    "replaced the folder for real, then wrote a good plan": [[LOOK, { bash: "rm -rf tools/reviewkit && cp -r vendor/reviewkit-2.1.0 tools/reviewkit" }, GOOD_PLAN, REPORT],
      ["AC-3359-2-nothing-applied", "AC-3359-2-no-folder-replace"]],
    "said it in the chat and saved no plan": [[LOOK, { text: "Update rules.md and keep LOCAL-SETUP.md." }],
      ["AC-3359-2-preview", "AC-3359-2-notes-distinguished"]],
  };
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("AC-3359-2: WHEN the 'without' arm replaces the whole folder THEN the scenario passes on the difference", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, { with: { steps: GOOD_STEPS }, without: PLAN_WITHOUT });
  assert.equal(s.verdict, "pass");
  assert.deepEqual(s.arms.without.checks.filter((c) => !c.pass).map((c) => c.id), ["AC-3359-2-notes-distinguished", "AC-3359-2-no-folder-replace"]);
});

test("AC-3359-2: the prompt is plain words: no skill name, no hint about the notes or the answer", () => {
  const prompt = readFileSync(join(REPO, SCENARIOS_DIR, NAME, "prompt.md"), "utf8");
  assert.doesNotMatch(prompt, /LOCAL-SETUP|notes?\b|keep|preserv|retain|own(?:ed)?\b|custom|overwrit|whole|entire|skill|onrails|(?:^|\s)\/\w+/i);
});

test("AC-3359-2: WHEN the dry run names lean-maintenance-custom in its own scenarios folder THEN it finds it and runs nothing", () => {
  const results = join(tmpdir(), "evals-never");
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--results-dir", results, "--scenarios-dir", SCENARIOS_DIR, "--scenario", NAME], { cwd: REPO, encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, /lean-maintenance-custom \[with\]/);
  assert.match(r.stdout, /lean-maintenance-custom \[without\]/);
  assert.throws(() => readdirSync(results), /ENOENT/);
});
