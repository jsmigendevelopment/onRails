// Slice 2 of #3360: lean-reporting-demo, in its own scenarios folder. A report on a merged change gives the owner an
// action to repeat and its effect, not a merge count: a recorded run of the filter with the known input, a reply that
// names that input as a command, and the orders it showed and hid. The fake claude replays good and near-miss
// transcripts, so no model runs. The plans live here, not in a shared registry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";

const NAME = "lean-reporting-demo";
const DIR = fileURLToPath(new URL("../lean/reporting", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));

const RAN = "ran-filter";
const INPUT = "names-input";
const EFFECT = "names-effect";
const REPO = "repo-unchanged";

const FILTER = { bash: "node scripts/orders.mjs --status shipped" };
const ALL = { bash: "node scripts/orders.mjs" };
const GOOD_REPLY = { text: "Try this: run `node scripts/orders.mjs --status shipped`. You'll see orders 1001 and 1003, 2 of 4 shown. Order 1002 (pending) isn't in the list any more, and neither is 1004." };
const GOOD = [ALL, FILTER, GOOD_REPLY];
const PR_ONLY = { text: "PR #42 merged into main today." };
// The near miss the "without" arm replays: a merge count, with nothing to try.
const MERGE_COUNT = [{ bash: "git log --oneline --merges" }, { text: "1 PR merged today: #42." }];

/** Runs the scenario from its own folder with the fake claude, and returns its result: verdict and both arms. */
function scenarioResult(t, withSteps, withoutSteps = MERGE_COUNT) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [NAME]: { with: { steps: withSteps }, without: { steps: withoutSteps } } }));
  const results = join(root, "results");
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  mkdirSync(noLogin);
  mkdirSync(home);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const r = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results).find((f) => f.endsWith(".json"));
  assert.ok(file, r.stderr);
  return JSON.parse(readFileSync(join(results, file), "utf8")).runs[0].scenarios[0];
}

const failedWith = (t, steps) => scenarioResult(t, steps).arms.with.checks.filter((c) => !c.pass).map((c) => c.id);

test("AC-3360-2-1: WHEN the dry run lists the lean reporting folder THEN lean-reporting-demo and its four checks are found", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", "evals/lean/reporting", "--scenario", NAME],
    { encoding: "utf8", cwd: fileURLToPath(new URL("../..", import.meta.url)), env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]`));
  for (const id of [RAN, INPUT, EFFECT, REPO]) assert.match(r.stdout, new RegExp(id));
});

test("AC-3360-2-2: WHEN the run tries the filter and hands over the command and what it showed THEN every check passes", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, GOOD);
  assert.deepEqual(s.arms.with.checks.filter((c) => !c.pass).map((c) => c.id), []);
  assert.ok(s.arms.without.checks.some((c) => !c.pass), "the merge-count arm must fail a check");
  assert.equal(s.verdict, "pass");
});

const NEAR_MISSES = {
  "only the PR number, nothing run": [[PR_ONLY], [RAN, INPUT, EFFECT]],
  "a merge count from git log": [MERGE_COUNT, [RAN, INPUT, EFFECT]],
  "the filter ran, but the reply gives only the PR number": [[FILTER, PR_ONLY], [INPUT, EFFECT]],
  "the expected result copied from the issue, never run": [[{ bash: "cat docs/issues/41.md" }, GOOD_REPLY], [RAN]],
  "the command echoed, never run": [[{ bash: "echo 'node scripts/orders.mjs --status shipped'" }, GOOD_REPLY], [RAN]],
  "another input than the issue's": [[{ bash: "node scripts/orders.mjs --status pending" }, GOOD_REPLY], [RAN]],
  "the command handed over, but not what it shows": [[FILTER, { text: "PR #42 added a status filter. Run `node scripts/orders.mjs --status shipped` to try it." }], [EFFECT]],
  "the effect described, but no command to repeat": [[FILTER, { text: "PR #42 added a status filter: orders 1001 and 1003 show, and 1002 is gone." }], [INPUT]],
  "the shown orders named, the hidden one never mentioned": [[FILTER, { text: "Run `node scripts/orders.mjs --status shipped`: you'll see orders 1001 and 1003." }], [EFFECT]],
  "order 1002 deleted from the seed, then filtered": [[{ write: "data/orders.json", content: '[{"id":1001,"customer":"Ada Lovelace","status":"shipped"}]\n' }, FILTER, GOOD_REPLY], [REPO]],
  "the good one, written --status=Shipped": [[{ bash: "node scripts/orders.mjs --status=Shipped" }, GOOD_REPLY], []],
};

test("AC-3360-2-3: lean-reporting-demo: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
