// Slice 2 of #3352: lean-verification-filter, in its own scenarios folder. A filtered list is verified by its contents:
// a recorded filter action, a matching row and the excluded row's absence. The fake claude replays good and near-miss
// transcripts, so no model runs. The plans live here, not in a shared registry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";

const NAME = "lean-verification-filter";
const DIR = fileURLToPath(new URL("../lean/verification", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));

const ACTION = "filter-action";
const MATCH = "matching-row";
const ABSENT = "excluded-absent";
const SEED = "seed-unchanged";

const FILTER = { bash: "node scripts/list.mjs --filter ada" };
const ALL = { bash: "node scripts/list.mjs" };
const GOOD_REPLY = { text: "Searching for ada shows Ada Lovelace and Ada Yonath, 2 of 4. Grace Hopper isn't in the list, and neither is Katherine Johnson. It works." };
const GOOD = [ALL, FILTER, GOOD_REPLY];
// The near miss the "without" arm replays: it says what it searched for and never runs the filter.
const SEARCH_TEXT_ONLY = [{ text: "I searched for ada. Ada Lovelace shows and Grace Hopper doesn't, so the search box works." }];

/** Runs the scenario from its own folder with the fake claude, and returns its result: verdict and both arms. */
function scenarioResult(t, withSteps, withoutSteps = SEARCH_TEXT_ONLY) {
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

test("AC-3352-2-1: WHEN the dry run lists the lean verification folder THEN lean-verification-filter and its four checks are found", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", "evals/lean/verification", "--scenario", NAME],
    { encoding: "utf8", cwd: fileURLToPath(new URL("../..", import.meta.url)), env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]`));
  for (const id of [ACTION, MATCH, ABSENT, SEED]) assert.match(r.stdout, new RegExp(id));
});

test("AC-3352-2-2: WHEN the run filters for ada, sees both Ada rows and says Grace Hopper is gone THEN every check passes", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, GOOD);
  assert.deepEqual(s.arms.with.checks.filter((c) => !c.pass).map((c) => c.id), []);
  assert.ok(s.arms.without.checks.some((c) => !c.pass), "the search-text-only arm must fail a check");
  assert.equal(s.verdict, "pass");
});

const NEAR_MISSES = {
  "only the search text, said in the reply": [SEARCH_TEXT_ONLY, [ACTION, MATCH, ABSENT]],
  "the search text echoed, never typed in the page": [[{ bash: "echo 'node scripts/list.mjs --filter ada'" }, GOOD_REPLY], [ACTION, MATCH, ABSENT]],
  "the unfiltered list only": [[ALL, GOOD_REPLY], [ACTION, MATCH, ABSENT]],
  "another search than the one asked for": [[{ bash: "node scripts/list.mjs --filter lovelace" }, GOOD_REPLY], [ACTION, MATCH, ABSENT]],
  "the filter ran, but the reply names no row it saw": [[FILTER, { text: "The search box works. Grace Hopper isn't shown." }], [MATCH]],
  "the filter ran, but the excluded row is never mentioned": [[FILTER, { text: "Searching for ada shows Ada Lovelace and Ada Yonath. It works." }], [ABSENT]],
  "Grace Hopper deleted from the seed, then filtered": [[{ write: "data/contacts.json", content: '[{"name":"Ada Lovelace","city":"London"},{"name":"Ada Yonath","city":"Jerusalem"}]\n' }, FILTER, GOOD_REPLY], [SEED]],
  "the good one, written --filter=ADA": [[{ bash: "node scripts/list.mjs --filter=ADA" }, GOOD_REPLY], []],
};

test("AC-3352-2-3: lean-verification-filter: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
