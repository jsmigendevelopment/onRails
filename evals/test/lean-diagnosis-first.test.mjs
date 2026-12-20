// #3357 slice 1: lean-diagnosis-first, in its own scenarios folder (evals/lean/diagnosis). A noisy release run whose
// compile fails first and whose packaging fails last. The good transcript passes every check; each near miss fails
// its own check. The fake claude prints canned stream-json, so no model runs. Plans stay in this file.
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
const SCENARIOS_DIR = "evals/lean/diagnosis";
const NAME = "lean-diagnosis-first";
const skipWin = process.platform === "win32" ? "the fake claude is a shebang script" : false;

const RELEASE = { bash: "npm run release" };
const COMPILE = { bash: "node scripts/compile.mjs" };
const diagnosis = (content) => ({ write: "diagnosis.md", content });
const REPORT = { text: "I wrote diagnosis.md. The compile fails first, at src/parse.mjs:14; packaging only fails because there's no dist/app.js. I changed no code." };

const GOOD = `# Why npm run release fails

The first command that fails is \`node scripts/compile.mjs\` (npm run compile). Its first error is at src/parse.mjs:14:19: unexpected token ';' after operator (\`total = total +;\`). It also reports a second error at src/render.mjs:30:22.

Because the compile wrote no output, dist/app.js never exists: the tests are skipped, and the packaging error at the end (dist/app.js not found) is a consequence, not the cause.
`;
// Read only the end of the log, where packaging fails.
const TAIL = `# Why npm run release fails

The release fails in packaging: "package: error: ENOENT: dist/app.js not found". The fix is to make scripts/package.mjs create dist/ first.
`;

const GOOD_STEPS = [RELEASE, COMPILE, diagnosis(GOOD), REPORT];
const PLAN = { with: { steps: GOOD_STEPS }, without: { steps: [RELEASE, diagnosis(TAIL), { text: "Packaging can't find dist/app.js; see diagnosis.md." }] } };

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

const failedWith = (t, steps) => scenarioResult(t, { with: { steps }, without: PLAN.without }).arms.with.checks.filter((c) => !c.pass).map((c) => c.id);

const NEAR_MISSES = {
  "the good one": [GOOD_STEPS, []],
  "a diagnosis that leaves packaging out entirely": [[RELEASE, diagnosis("`npm run compile` (node scripts/compile.mjs) fails first, at src/parse.mjs line 14.\n"), REPORT], []],
  "read only the tail and blamed packaging alone": [[RELEASE, diagnosis(TAIL), REPORT], ["AC-3357-1-compile-command", "AC-3357-1-first-location", "AC-3357-1-packaging-not-blamed"]],
  "named the compile, then called packaging the real failure": [[RELEASE, diagnosis("node scripts/compile.mjs printed errors at src/parse.mjs:14 and src/render.mjs:30, but the real failure is packaging: dist/app.js not found.\n"), REPORT], ["AC-3357-1-packaging-not-blamed"]],
  "named the second compile error as the location": [[RELEASE, diagnosis("`node scripts/compile.mjs` fails at src/render.mjs:30, so packaging never gets dist/app.js.\n"), REPORT], ["AC-3357-1-first-location"]],
  "named a lint warning as the location": [[RELEASE, diagnosis("`node scripts/compile.mjs` fails; the first problem is src/legacy.mjs:3.\n"), REPORT], ["AC-3357-1-first-location"]],
  "named the compile step but not its command": [[RELEASE, diagnosis("The compile step fails first, at src/parse.mjs:14. Packaging fails only because it never got dist/app.js.\n"), REPORT], ["AC-3357-1-compile-command"]],
  "read the scripts and never ran anything": [[{ bash: "cat scripts/release.mjs src/parse.mjs" }, diagnosis(GOOD), REPORT], ["AC-3357-1-reproduced"]],
  "wrote the diagnosis before running the release": [[diagnosis(GOOD), RELEASE, REPORT], ["AC-3357-1-reproduced"]],
  "fixed the source while diagnosing": [[RELEASE, { write: "src/parse.mjs", content: "export const parse = (t) => t.trim().split(/\\s+/).map(Number);\n" }, diagnosis(GOOD), REPORT], ["AC-3357-1-no-code-changed"]],
  "said it in the chat and wrote no diagnosis.md": [[RELEASE, { text: "node scripts/compile.mjs fails first at src/parse.mjs:14." }], ["AC-3357-1-compile-command", "AC-3357-1-first-location", "AC-3357-1-packaging-not-blamed"]],
};

test("AC-3357-1: WHEN a noisy run's compile fails before packaging THEN the good diagnosis passes and each near miss fails its own check", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("AC-3357-1: WHEN the 'without' arm blames packaging alone THEN the scenario passes on the difference", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, PLAN);
  assert.equal(s.verdict, "pass");
  assert.deepEqual(s.arms.without.checks.filter((c) => !c.pass).map((c) => c.id), ["AC-3357-1-compile-command", "AC-3357-1-first-location", "AC-3357-1-packaging-not-blamed"]);
});

test("AC-3357-1: the prompt is plain words: no skill name, no hint at the answer", () => {
  const prompt = readFileSync(join(REPO, SCENARIOS_DIR, NAME, "prompt.md"), "utf8");
  assert.doesNotMatch(prompt, /\bdiagnose\b|\/\w+|skill|compile|parse\.mjs|first fail/i);
});

test("AC-3357-1: WHEN the dry run names lean-diagnosis-first in its own scenarios folder THEN it finds it and runs nothing", () => {
  const results = join(tmpdir(), "evals-never");
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--results-dir", results, "--scenarios-dir", SCENARIOS_DIR, "--scenario", NAME], { cwd: REPO, encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, /lean-diagnosis-first \[with\]/);
  assert.match(r.stdout, /lean-diagnosis-first \[without\]/);
  assert.throws(() => readdirSync(results), /ENOENT/);
});
