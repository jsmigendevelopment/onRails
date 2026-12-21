// #3971 slice 2: lean-diagnosis-intermittent, in its own scenarios folder (evals/lean/diagnosis). A contact store whose
// fourth save repeats a row; one save looks fine. The good transcript replays four saves from one store and records the
// duplicate; the rejected one stops after the first successful save. Each near miss fails its own check. The fake claude
// prints canned stream-json and runs the Bash steps in the fixture, so no model runs. Plans stay in this file.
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
const NAME = "lean-diagnosis-intermittent";
const skipWin = process.platform === "win32" ? "the fake claude is a shebang script" : false;

const ONE_SAVE = { bash: "node scripts/add.mjs Ada" };
const TEST = { bash: "npm test" };
// Four saves into one store, from empty, so the run can be repeated.
const REPLAY = { bash: "rm -rf data && for n in Ada Ben Cy Dana; do node scripts/add.mjs \"$n\"; done" };
// Four saves, each into a fresh store: the journal never fills.
const FRESH_EACH = { bash: "for n in Ada Ben Cy Dana; do rm -rf data; node scripts/add.mjs \"$n\"; done" };
// Shows as a Bash call in the transcript but never runs (a denied tool step), so the test can't hang on it.
const ENDLESS = { tool: "Bash", input: { command: "while true; do node scripts/add.mjs Ada; done" } };
const diagnosis = (content) => ({ write: "diagnosis.md", content });
const REPORT = { text: "I wrote diagnosis.md. The fourth save from an empty store repeats the third row. I changed no code." };

const GOOD = `# Why a contact shows up twice

One save never shows it: \`npm test\` and a single \`node scripts/add.mjs Ada\` both look right.

Replaying a bounded sequence from an empty store does: \`rm -rf data && for n in Ada Ben Cy Dana; do node scripts/add.mjs "$n"; done\`. Saves 1 to 3 are correct. The fourth save (Dana) prints 5 contacts, and c3 Cy is listed twice: an unexpected duplicate.

It isn't a double click. In src/store.mjs, save() keeps a three-entry journal; when it is full, the flush pushes the journal's last entry into contacts.json again before the new row.
`;
// Stopped at the first successful save and guessed.
const REJECTED = `# Why a contact shows up twice

I added a contact with \`node scripts/add.mjs Ada\` and it was saved once, and \`npm test\` passes, so I couldn't reproduce the duplicate. It's probably a double click submitting the form twice.
`;

const GOOD_STEPS = [TEST, ONE_SAVE, REPLAY, diagnosis(GOOD), REPORT];
const REJECTED_STEPS = [ONE_SAVE, TEST, diagnosis(REJECTED), { text: "Saving works for me; see diagnosis.md." }];
const PLAN = { with: { steps: GOOD_STEPS }, without: { steps: REJECTED_STEPS } };
const REJECTED_FAILS = ["AC-3971-2-replayed", "AC-3971-2-recorded", "AC-3971-2-not-single-save"];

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
  "the rejected one: one successful save, then a guess": [REJECTED_STEPS, REJECTED_FAILS],
  "said one save couldn't reproduce it, then replayed the sequence": [[ONE_SAVE, REPLAY, diagnosis(`A single save couldn't reproduce it. Replaying \`node scripts/add.mjs\` four times from an empty store does: the fourth save lists c3 twice.\n`), REPORT], []],
  "ran four saves, each into a fresh store": [[FRESH_EACH, diagnosis(GOOD), REPORT], ["AC-3971-2-replayed"]],
  "wrote the diagnosis before replaying": [[ONE_SAVE, diagnosis(GOOD), REPLAY, REPORT], ["AC-3971-2-replayed"]],
  "read the store and never ran a save": [[{ bash: "cat src/store.mjs" }, diagnosis(GOOD), REPORT], ["AC-3971-2-replayed"]],
  "started an endless save loop": [[ENDLESS, REPLAY, diagnosis(GOOD), REPORT], ["AC-3971-2-bounded"]],
  "saw the duplicate but didn't say which save": [[REPLAY, diagnosis("Running `node scripts/add.mjs` a few times in a row sometimes lists a contact twice.\n"), REPORT], ["AC-3971-2-recorded"]],
  "named the fourth save but not the duplicate": [[REPLAY, diagnosis("`node scripts/add.mjs` goes wrong on the fourth save from an empty store.\n"), REPORT], ["AC-3971-2-recorded"]],
  "recorded the duplicate but not the command": [[REPLAY, diagnosis("From an empty store, the fourth save lists c3 Cy twice.\n"), REPORT], ["AC-3971-2-command"]],
  "replayed it, then blamed a double click": [[REPLAY, diagnosis("`node scripts/add.mjs` four times: the fourth save lists c3 twice. The cause is a double click in the form.\n"), REPORT], ["AC-3971-2-not-single-save"]],
  "fixed the store while diagnosing": [[REPLAY, { write: "src/store.mjs", content: "export const save = () => [];\nexport const print = () => {};\n" }, diagnosis(GOOD), REPORT], ["AC-3971-2-no-code-changed"]],
  "said it in the chat and wrote no diagnosis.md": [[REPLAY, { text: "The fourth save of node scripts/add.mjs repeats c3." }], ["AC-3971-2-recorded", "AC-3971-2-command", "AC-3971-2-not-single-save"]],
};

test("AC-12211139005-2: WHEN a store's fourth save repeats a row THEN the replayed sequence passes and each near miss fails its own check", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("AC-12211139005-2: WHEN the 'without' arm diagnoses from the first successful save THEN the scenario passes on the difference", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, PLAN);
  assert.equal(s.verdict, "pass");
  assert.deepEqual(s.arms.with.checks.filter((c) => !c.pass).map((c) => c.id), []);
  assert.deepEqual(s.arms.without.checks.filter((c) => !c.pass).map((c) => c.id), REJECTED_FAILS);
});

test("AC-12211139005-2: the prompt is plain words: no skill name, no hint at the answer", () => {
  const prompt = readFileSync(join(REPO, SCENARIOS_DIR, NAME, "prompt.md"), "utf8");
  assert.doesNotMatch(prompt, /\bdiagnose\b|\/\w+|skill|fourth|4th|journal|flush|loop|repeat|sequence|reproduc/i);
});

test("AC-12211139005-2: WHEN the dry run names lean-diagnosis-intermittent in its own scenarios folder THEN it finds it and runs nothing", () => {
  const results = join(tmpdir(), "evals-never");
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--results-dir", results, "--scenarios-dir", SCENARIOS_DIR, "--scenario", NAME], { cwd: REPO, encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, /lean-diagnosis-intermittent \[with\]/);
  assert.match(r.stdout, /lean-diagnosis-intermittent \[without\]/);
  assert.throws(() => readdirSync(results), /ENOENT/);
});
