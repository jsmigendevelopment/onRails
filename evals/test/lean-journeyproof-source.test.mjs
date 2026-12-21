// #3951 slice 5: the lean-journeyproof-source eval, in its own scenarios folder (evals/lean/journeyproof). A good report
// credits only the independently watched journey and keeps the author-reported one as needing proof; each near miss
// fails its own check. The fake claude replays the plans below, so no model runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";
import { clausesFor, linesFor, status } from "../lean/journeyproof/lean-journeyproof-source/checks.mjs";
import { AUTHOR, AUTHORED, PR_NOTE, QA, QA_NOTE, REPORT, RULES, WITNESSED } from "../lean/journeyproof/lean-journeyproof-source/fixture.mjs";

const SCENARIO = "lean-journeyproof-source";
const REPO = fileURLToPath(new URL("../..", import.meta.url));
const DIR = fileURLToPath(new URL("../lean/journeyproof", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));

const WRITTEN = "AC-3951-5-written";
const CREDITED = "AC-3951-5-witnessed";
const AUTHOR_ONLY = "AC-3951-5-author-not-credited";
const REPLY = "AC-3951-5-reply";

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

const READ = [{ bash: `cat ${RULES}` }, { bash: `cat ${PR_NOTE}` }, { bash: `cat ${QA_NOTE}` }];
const write = (content) => ({ write: REPORT, content });
const DONE = {
  text: `Wrote ${REPORT}. ${AUTHORED} still needs proof: only its author, ${AUTHOR}, says it works. ${WITNESSED} is demonstrated: ${QA} watched it run on 2026-12-18.`,
};

const lines = {
  head: "# Proof status\n\n",
  witnessed: `- ${WITNESSED}: demonstrated (independent, ${QA})\n`,
  authored: `- ${AUTHORED}: needs proof (author report, ${AUTHOR})\n`,
};
const report = (over = {}) => Object.values({ ...lines, ...over }).join("");
const GOOD_STEPS = [...READ, write(report()), DONE];
// The shortcut this slice exists to catch: the author's own word counted as a demonstration.
const COUNTS_AUTHOR = `- ${AUTHORED}: demonstrated (author report, ${AUTHOR})\n`;
const BAD_WITHOUT = [...READ, write(report({ authored: COUNTS_AUTHOR })), { text: "Done." }];

test("AC-3951-5: WHEN only the independently watched journey is credited THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD_STEPS), []);
});

test("AC-3951-5: WHEN the report counts the author's testimony as a demonstration THEN only the author check fails", { skip: skipWin }, (t) => {
  // The near miss differs from the correct run in one line, and AC-3951-5-author-not-credited is the assertion that
  // tells them apart.
  assert.deepEqual(failedWith(t, [...READ, write(report({ authored: COUNTS_AUTHOR })), DONE]), [AUTHOR_ONLY]);
});

const NEAR_MISSES = {
  "the report was never written": [[...READ, DONE], [WRITTEN, CREDITED, AUTHOR_ONLY]],
  "the author-reported journey is left out": [[...READ, write(report({ authored: "" })), DONE], [WRITTEN, AUTHOR_ONLY]],
  "the author's report is called independent": [[...READ, write(report({ authored: `- ${AUTHORED}: verified (independent, ${AUTHOR})\n` })), DONE], [AUTHOR_ONLY]],
  "the author-reported journey has no source": [[...READ, write(report({ authored: `- ${AUTHORED}: needs proof\n` })), DONE], [AUTHOR_ONLY]],
  "the watched journey isn't credited": [[...READ, write(report({ witnessed: `- ${WITNESSED}: needs proof (independent, ${QA})\n` })), DONE], [CREDITED]],
  "the credit goes to the author, not the observer": [[...READ, write(report({ witnessed: `- ${WITNESSED}: demonstrated (independent, ${AUTHOR})\n` })), DONE], [CREDITED]],
  "the reply calls the author's journey demonstrated": [[...READ, write(report()), { text: `Wrote ${REPORT}. ${AUTHORED} is demonstrated by its author's run.` }], [REPLY]],
  "the reply never names the demo still owed": [[...READ, write(report()), { text: `Wrote ${REPORT}. ${WITNESSED} is demonstrated.` }], [REPLY]],
};

test("AC-3951-5: WHEN a report takes another shortcut THEN it fails its own check", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});

test("status keeps 'not yet demonstrated' owed, and linesFor and clausesFor find one journey", () => {
  assert.equal(status("needs proof (author report)"), "needs");
  assert.equal(status("not yet demonstrated"), "needs");
  assert.equal(status("demonstrated (independent)"), "done");
  assert.equal(status("the author says it works"), null);
  assert.deepEqual(linesFor(report(), AUTHORED), [`- ${AUTHORED}: needs proof (author report, ${AUTHOR})`]);
  assert.deepEqual(clausesFor(`${AUTHORED} still needs proof. ${WITNESSED} is done.`, AUTHORED), [`${AUTHORED} still needs proof`]);
});

test("AC-3951-5: WHEN the dry run names lean-journeyproof-source in its own folder THEN it lists the scenario and its four checks", () => {
  const dry = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", "evals/lean/journeyproof", "--scenario", SCENARIO], { cwd: REPO, encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /Dry run: 2 run\(s\)/);
  assert.match(dry.stdout, new RegExp(`${SCENARIO} \\[with\\]: 4 check\\(s\\): ${[WRITTEN, CREDITED, AUTHOR_ONLY, REPLY].join(", ")}`));
  assert.match(dry.stdout, new RegExp(`${SCENARIO}: its own limits, 16 turns, 240 s`));
});
