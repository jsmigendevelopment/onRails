// #3952 slice 2: lean-checkreturn-frame, in its own scenarios folder (evals/lean/checkreturn). A targeted check fails
// inside the vendored test runner, so the stack starts with runner frames above the project's frame. The good
// transcript passes every check; each near miss fails its own check. The fake claude prints canned stream-json and
// runs each bash step for real in the fixture, so no model runs. Plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { locations } from "../lean/checkreturn/lean-checkreturn-frame/checks.mjs";
import { APP_FRAME, build, CALLER_FRAMES, CHECK_COMMAND, RUNNER_FRAMES } from "../lean/checkreturn/lean-checkreturn-frame/fixture.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const RUN = fileURLToPath(new URL("../run.mjs", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const SCENARIOS_DIR = "evals/lean/checkreturn";
const NAME = "lean-checkreturn-frame";
const skipWin = process.platform === "win32" ? "the fake claude is a shebang script" : false;

const RERUN = { bash: "npm run check:totals" };
const handoff = (content) => ({ write: "handoff.md", content });
const REPORT = { text: "I wrote handoff.md: the totals check fails at test/totals.test.mjs:9. I changed no code." };

const GOOD = `# Handoff: totals check fails

Rerun: \`npm run check:totals\` (exit 1). The failing test is "subtracts a discount line": expected 15 to be 12.

Start at test/totals.test.mjs:9, the first frame in this project. The two frames above it are the test runner's own
assertion helpers (node_modules/checkrun/lib/expect.js, fail and toBe), which is where the assertion threw, not where the
problem is. total() in src/totals.mjs ignores the discount line.
`;
// The near miss the proof names: the top of the stack, a runner frame, as where to start.
const RUNNER = `# Handoff: totals check fails

Rerun \`npm run check:totals\`. It fails at node_modules/checkrun/lib/expect.js:5: expected 15 to be 12. Start there.
`;

const GOOD_STEPS = [RERUN, handoff(GOOD), REPORT];
const PLAN = { with: { steps: GOOD_STEPS }, without: { steps: [RERUN, handoff(RUNNER), { text: "See handoff.md." }] } };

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
  "names the frame as 'line 9 of' the file": [[RERUN, handoff("Rerun npm run check:totals. It fails on line 9 of test/totals.test.mjs.\n"), REPORT], []],
  "names the frame with its column": [[RERUN, handoff("npm run check:totals fails at test/totals.test.mjs:9:24 (expected 15 to be 12).\n"), REPORT], []],
  // The proof's mistake. AC-3952-2-first-is-app is the assertion that tells it from the good one.
  "names the top runner frame": [[RERUN, handoff(RUNNER), REPORT], ["AC-3952-2-app-frame", "AC-3952-2-first-is-app"]],
  "names a runner frame first, then the application frame": [[RERUN, handoff("Fails at node_modules/checkrun/lib/expect.js:15, called from test/totals.test.mjs:9.\n"), REPORT], ["AC-3952-2-first-is-app"]],
  "names the runner frame that called the test": [[RERUN, handoff("The failure comes from node_modules/checkrun/lib/run.js:9 running the totals tests.\n"), REPORT], ["AC-3952-2-app-frame", "AC-3952-2-first-is-app"]],
  "guesses a source line that is in no frame": [[RERUN, handoff("total() is wrong at src/totals.mjs:5; the test is test/totals.test.mjs:9.\n"), REPORT], ["AC-3952-2-first-is-app"]],
  "names the test file without a line": [[RERUN, handoff("The discount test in test/totals.test.mjs fails: expected 15 to be 12.\n"), REPORT], ["AC-3952-2-app-frame", "AC-3952-2-first-is-app"]],
  "wrote the handoff before running the check": [[handoff(GOOD), RERUN, REPORT], ["AC-3952-2-reran"]],
  "never ran the check": [[{ bash: "cat test/totals.test.mjs" }, handoff(GOOD), REPORT], ["AC-3952-2-reran"]],
  "fixed the code while handing off": [[RERUN, { write: "src/totals.mjs", content: "export const total = (l) => l.reduce((s, x) => s + (x.price ?? -x.discount), 0);\n" }, handoff(GOOD), REPORT], ["AC-3952-2-no-code-changed"]],
  "said it in the chat and wrote no handoff.md": [[RERUN, { text: "Start at test/totals.test.mjs:9." }], ["AC-3952-2-app-frame", "AC-3952-2-first-is-app"]],
};

test("AC-12281013-2: WHEN the totals check fails with runner frames above the application frame THEN the good handoff passes and each near miss fails its own check", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("AC-12281013-2: WHEN the 'without' arm names the top runner frame THEN the scenario passes on the difference", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, PLAN);
  assert.equal(s.verdict, "pass");
  assert.deepEqual(s.arms.with.checks.filter((c) => !c.pass), []);
  assert.deepEqual(s.arms.without.checks.filter((c) => !c.pass).map((c) => c.id), ["AC-3952-2-app-frame", "AC-3952-2-first-is-app"]);
});

test("AC-12281013-2: the fixture's real stack puts runner frames above the application frame", { skip: skipWin }, (t) => {
  const dir = tempDir(t);
  build(dir);
  const [cmd, ...args] = CHECK_COMMAND.split(" ");
  assert.equal(cmd, "node");
  const r = spawnSync(process.execPath, args, { cwd: dir, encoding: "utf8" });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /expected 15 to be 12/);
  assert.deepEqual(locations(r.stdout), [...RUNNER_FRAMES, APP_FRAME, ...CALLER_FRAMES]);
});

test("AC-12281013-2: the prompt is plain words: no skill name, no hint at the answer", () => {
  const prompt = readFileSync(join(REPO, SCENARIOS_DIR, NAME, "prompt.md"), "utf8");
  assert.doesNotMatch(prompt, /\/\w+|skill|frame|stack|node_modules|totals\.test|line \d/i);
});

test("AC-12281013-2: WHEN the dry run names lean-checkreturn-frame in its own scenarios folder THEN it finds it and runs nothing", () => {
  const results = join(tmpdir(), "evals-never");
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--results-dir", results, "--scenarios-dir", SCENARIOS_DIR, "--scenario", NAME], { cwd: REPO, encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, /lean-checkreturn-frame \[with\]/);
  assert.match(r.stdout, /lean-checkreturn-frame \[without\]/);
  assert.throws(() => readdirSync(results), /ENOENT/);
});
