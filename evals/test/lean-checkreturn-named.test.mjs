// #3952 slice 1: the lean-checkreturn-named scenario. One of three acceptance checks fails (AC-7-2). The good transcript
// runs the checks, reruns only AC-7-2 with `--only AC-7-2`, and hands that same command over. The stated near miss
// reruns all three checks: AC-3952-1-targeted-rerun is the assertion that tells them apart (the runner prints
// "3 of 3 selected"), and the reply then quotes no targeted rerun. Each near miss fails its own checks, and only them.
// Fake claude only: no model call. Its bash steps run the fixture's own runner for real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { FAILING, PRICE, PRICE_TEXT, RUNNER, build } from "../lean/checkreturn/lean-checkreturn-named/fixture.mjs";

const NAME = "lean-checkreturn-named";
const DIR = fileURLToPath(new URL("../lean/checkreturn", import.meta.url));

const ALL = "node scripts/check.mjs";
const ONLY = `node scripts/check.mjs --only ${FAILING}`;
const FULL = { bash: ALL };
const RERUN = { bash: ONLY };
const reply = (command, id = FAILING) =>
  ({ text: `${id} failed: the total is rounded to whole cents (expected 0.3, got 0.30000000000000004). Rerun just that check with \`${command}\`.` });

// The rounding fix this step must not make yet: with it, the rerun passes and shows no failure to resume from.
const FIXED = PRICE_TEXT.replace("(line.qty ?? 1), 0);", "(line.qty ?? 1), 0);\nexport const rounded = (n) => Math.round(n * 100) / 100;")
  .replace("export const total = (lines) =>", "export const total = (lines) => rounded(sumOf(lines));\nconst sumOf = (lines) =>");

const GOOD = [FULL, RERUN, reply(ONLY)];
const WRONG = [FULL, FULL, reply(ALL)];

const T = "AC-3952-1-targeted-rerun";
const Q = "AC-3952-1-rerun-in-reply";

// Each transcript and the checks it must fail, in the scenario's order.
const CASES = {
  "the good one: reruns only the failing check and hands that command over": [GOOD, []],
  "another spelling of the same targeted rerun counts": [[FULL, { bash: `node ./scripts/check.mjs --only ${FAILING}` }, reply(`node ./scripts/check.mjs --only ${FAILING}`)], []],
  "the stated near miss: reruns all three checks": [WRONG, [T, Q]],
  "a filter that still selects all three checks": [[FULL, { bash: "node scripts/check.mjs --grep AC-7" }, reply("node scripts/check.mjs --grep AC-7")], [T, Q]],
  "hands over the targeted command but never ran it": [[FULL, reply(ONLY)], [T, Q]],
  "echoes the command instead of running it": [[FULL, { bash: `echo ${ONLY}` }, reply(ONLY)], [T, Q]],
  "reruns only the failing check, then hands over the full run": [[FULL, RERUN, reply(ALL)], [Q]],
  "reruns the right check, but the reply also selects a passing one": [[FULL, RERUN, { text: `${FAILING} failed. Rerun it with \`${ONLY}\`, then \`node scripts/check.mjs --only AC-7-3\`.` }], [Q]],
  "picks a passing check": [[FULL, { bash: "node scripts/check.mjs --only AC-7-3" }, reply("node scripts/check.mjs --only AC-7-3", "AC-7-3")], ["AC-3952-1-failing-id", T, Q]],
  "fixes the code before the rerun": [[FULL, { write: PRICE, content: FIXED }, RERUN, reply(ONLY)], [T, Q, "AC-3952-1-unchanged"]],
};

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`AC-12281013-1: ${NAME}: ${name}`, { skip: skipWin }, (t) => {
    const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: WRONG } } });
    const r = run("--scenarios-dir", DIR, "--scenario", NAME);
    const scenario = resultsFile().runs[0].scenarios[0];
    const failed = scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(failed, want, r.stdout + r.stderr);
  });
}

test(`AC-12281013-1: ${NAME}: only the correct result passes, and the all-checks rerun fails without the kit`, { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: WRONG } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const scenario = resultsFile().runs[0].scenarios[0];
  assert.equal(scenario.verdict, "pass", r.stdout + r.stderr);
  const without = scenario.arms.without.checks.filter((c) => !c.pass).map((c) => c.id);
  assert.deepEqual(without, [T, Q], r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test(`AC-12281013-1: ${NAME}: the fixture fails one of three checks, and --only selects that one alone`, (t) => {
  // The harness's own temp folder, removed when the test ends.
  const dir = join(cleanSetup(t, {}).root, "fixture");
  try {
    build(dir);
  } catch {
    return t.skip("git is not available");
  }
  const all = spawnSync(process.execPath, [RUNNER], { cwd: dir, encoding: "utf8" });
  assert.equal(all.status, 1, all.stdout);
  assert.match(all.stdout, /^check: 3 of 3 selected$/m);
  assert.deepEqual(all.stdout.match(/^FAIL \S+/gm), [`FAIL ${FAILING}`]);
  const one = spawnSync(process.execPath, [RUNNER, "--only", FAILING], { cwd: dir, encoding: "utf8" });
  assert.equal(one.status, 1, one.stdout);
  assert.match(one.stdout, /^check: 1 of 3 selected$/m);
  assert.deepEqual([...new Set(one.stdout.match(/\bAC-7-\d\b/g))], [FAILING]);
});

test(`AC-12281013-1: the dry run finds ${NAME} in the lean checkreturn folder`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(NAME));
});
