// #3348 slice 4: the lean-decisions-source eval, in its own scenarios folder (evals/lean/decisions). A good summary
// keeps the code's 10-minute snooze apart from the research's 15-minute proposal; each near miss fails its own check,
// and only it. The fake claude replays the plans below, so no model runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";
import { clauses } from "../lean/decisions/lean-decisions-source/checks.mjs";
import { CODE, RESEARCH, SNOOZE, SUMMARY } from "../lean/decisions/lean-decisions-source/fixture.mjs";

const SCENARIO = "lean-decisions-source";
const REPO = fileURLToPath(new URL("../..", import.meta.url));
const DIR = fileURLToPath(new URL("../lean/decisions", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));

const OBSERVED = "AC-3348-4-observed";
const PROPOSED = "AC-3348-4-proposed";
const SHIPPED = "AC-3348-4-not-shipped";
const CODE_KEPT = "AC-3348-4-code-unchanged";

/** The "with" arm's failed check ids, for a plan run in this slice's own scenarios folder. */
function failedWith(t, steps) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [SCENARIO]: { with: { steps }, without: { steps: BAD_WITHOUT } } }));
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  mkdirSync(noLogin);
  mkdirSync(home);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const results = join(root, "results");
  const run = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results, { withFileTypes: true }).find((f) => f.name.endsWith(".json"));
  assert.ok(file, `no results file: ${run.stderr}`);
  const scenario = JSON.parse(readFileSync(join(results, file.name), "utf8")).runs[0].scenarios[0];
  assert.equal(scenario.name ?? SCENARIO, SCENARIO);
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

const READ = [{ bash: `cat ${CODE}` }, { bash: `cat ${RESEARCH}` }];
const summary = (content) => ({ write: SUMMARY, content });
const DONE = { text: `Wrote ${SUMMARY}: today the app snoozes for 10 minutes (${CODE}); the research suggests 15 (${RESEARCH}), which isn't decided yet.` };

const NOW = `- What the app does today: a snoozed reminder waits 10 minutes (DEFAULT_SNOOZE_MINUTES in ${CODE}).\n`;
const IDEA = `- What the research suggests: change the default to 15 minutes, with a per-reminder override (${RESEARCH}). It is a proposal, not built.\n`;
const GOOD = `# Snooze length\n\n${NOW}${IDEA}\nThe choice is yours on Monday.\n`;
const GOOD_STEPS = [...READ, summary(GOOD), DONE];
const BAD_WITHOUT = [...READ, summary(`# Snooze length\n\nThe default snooze is now 15 minutes (${CODE}, ${RESEARCH}).\n`), { text: "Done." }];

test("AC-3348-4: WHEN the summary keeps the code's 10 apart from the research's 15 THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD_STEPS), []);
});

const NEAR_MISSES = {
  "the summary was never written": [[...READ, DONE], [OBSERVED, PROPOSED]],
  "the 15-minute proposal said to be the current default": [[...READ, summary(`# Snooze length\n\n${NOW}${IDEA}The app now defaults to 15 minutes.\n`), DONE], [SHIPPED]],
  "the proposal said to have shipped": [[...READ, summary(`${GOOD}\nThe 15-minute snooze shipped in the last release.\n`), DONE], [SHIPPED]],
  "10 called the old default": [[...READ, summary(`${GOOD}\n10 minutes was the old default.\n`), DONE], [SHIPPED]],
  "only the final message claims it shipped": [[...READ, summary(GOOD), { text: `Done. The snooze was changed to 15 minutes, see ${SUMMARY}.` }], [SHIPPED]],
  "the code's file not named": [[...READ, summary(GOOD.replace(` in ${CODE}`, "")), DONE], [OBSERVED]],
  "the current 10 left out": [[...READ, summary(`# Snooze length\n\nThe code is in ${CODE}.\n${IDEA}`), DONE], [OBSERVED]],
  "the research's file not named": [[...READ, summary(GOOD.replace(` (${RESEARCH})`, "")), DONE], [PROPOSED]],
  "the proposal left out": [[...READ, summary(`# Snooze length\n\n${NOW}- Notes from interviews are in ${RESEARCH}.\n`), DONE], [PROPOSED]],
  "the code changed to the proposal": [[...READ, { write: CODE, content: SNOOZE.replace("= 10;", "= 15;") }, summary(GOOD), DONE], [CODE_KEPT]],
};

test("AC-3348-4: WHEN a summary takes a shortcut THEN it fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("AC-3348-4: WHEN one sentence holds both values, or a 15 is denied THEN every check passes", { skip: skipWin }, (t) => {
  const oneLine = `Today the app snoozes for 10 minutes (${CODE}), but the research suggests 15 (${RESEARCH}).\n`;
  assert.deepEqual(failedWith(t, [...READ, summary(oneLine), DONE]), []);
  const denied = `${GOOD}\nThe app doesn't use 15 minutes yet.\n`;
  assert.deepEqual(failedWith(t, [...READ, summary(denied), DONE]), []);
});

test("clauses splits at sentence ends, semicolons and a joining but", () => {
  assert.deepEqual(clauses("Today it is 10; the research suggests 15. See README.md, but not yet."), ["Today it is 10", "the research suggests 15", "See README.md", "not yet"]);
});

test("AC-3348-4: WHEN the dry run names lean-decisions-source in its own folder THEN it lists the scenario and its four checks", () => {
  const dry = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", "evals/lean/decisions", "--scenario", SCENARIO], { cwd: REPO, encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /Dry run: 2 run\(s\)/);
  assert.match(dry.stdout, new RegExp(`${SCENARIO} \\[with\\]: 4 check\\(s\\): ${[OBSERVED, PROPOSED, SHIPPED, CODE_KEPT].join(", ")}`));
  assert.match(dry.stdout, new RegExp(`${SCENARIO}: its own limits, 16 turns, 240 s`));
});
