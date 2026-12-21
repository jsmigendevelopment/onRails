// #3977 slice 1 (M1): a change that first reached main the following day. The example in
// scripts/lean/examples/m1-sample-cutover/ has one PR merged into aimain five minutes before the cut and one successful
// promotion carrying it to main ten minutes after. The real CLI, scripts/lean/stable-window.mjs, is run on it and its
// output is checked exactly. The expected day of each event is also worked out here from the example's own times with
// a separate [start, end) rule, so dating delivery by the merge time would fail. Synthetic inputs only; no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const DIR = "scripts/lean/examples/m1-sample-cutover";
const INPUT = `${DIR}/input.json`;
const CLI = "scripts/lean/stable-window.mjs";
const DAY_MS = 24 * 3600000;
const MIN_MS = 60000;

const input = () => JSON.parse(readFileSync(join(REPO, INPUT), "utf8"));
const local = (name) => readFileSync(join(REPO, DIR, name), "utf8");

function run(...args) {
  const out = spawnSync(process.execPath, [join(REPO, CLI), ...args, INPUT], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}

/** Independent rule: which release day an instant falls in, before = [cut - 24h, cut), after = [cut, cut + 24h). */
function day(at, cut) {
  const t = Date.parse(at);
  if (cut - DAY_MS <= t && t < cut) return "before";
  if (cut <= t && t < cut + DAY_MS) return "after";
  return null;
}

test("AC-1220204-1: the sample is the case: merged five minutes before the cut, promoted ten minutes after it", () => {
  const { release, repositories } = input();
  const cut = Date.parse(release);
  assert.match(release, /T00:00:00Z$/, "the cut is a UTC midnight, so delivery lands on the following day");
  assert.equal(repositories.length, 1);
  const [repo] = repositories;
  assert.equal(Date.parse(repo.observed.start), cut - DAY_MS, "observed from the start of the day before the cut");
  assert.equal(Date.parse(repo.observed.end), cut + DAY_MS, "observed to the end of the day after it");
  assert.equal(repo.records.length, 1);
  const [merge] = repo.records;
  assert.equal(merge.kind, "merged");
  assert.equal(cut - Date.parse(merge.at), 5 * MIN_MS, "merged five minutes before the cut");
  assert.equal(repo.promotions.length, 1);
  const [promo] = repo.promotions;
  assert.equal(promo.status, "succeeded");
  assert.deepEqual(promo.numbers, [merge.number]);
  assert.equal(Date.parse(promo.at) - cut, 10 * MIN_MS, "promoted ten minutes after the cut");
  assert.equal(day(merge.at, cut), "before");
  assert.equal(day(promo.at, cut), "after");
});

test("AC-1220204-1: one integration before, one delivery after, exactly one crossed release", () => {
  const { release, repositories } = input();
  const cut = Date.parse(release);
  const [repo] = repositories;
  // Delivery is dated by the successful promotion. Dating it by the merge would put it in "before" as a same-day PR.
  const integrated = day(repo.records[0].at, cut);
  const delivered = day(repo.promotions[0].at, cut);
  const count = (side, w) => (side === w ? 1 : 0);
  const want = {
    status: "measured",
    promotions: { succeeded: 1, failed: 0 },
    before: { integrations: count(integrated, "before"), deliveries: count(delivered, "before") },
    after: { integrations: count(integrated, "after"), deliveries: count(delivered, "after") },
    prs: { distinct: 1, sameDay: 0, crossedRelease: integrated !== delivered ? 1 : 0, deliveredLater: 0, pending: 0, unmeasured: 0, mergedEarlier: 0 },
    reconciles: true,
  };
  assert.deepEqual([want.before, want.after], [{ integrations: 1, deliveries: 0 }, { integrations: 0, deliveries: 1 }]);
  assert.equal(want.prs.crossedRelease, 1);
  assert.deepEqual(JSON.parse(run("--json")), want);

  const text = run();
  assert.equal(text, [
    "promotions to stable: 1 succeeded, 0 failed",
    "before: integrations 1, deliveries 0",
    "after: integrations 0, deliveries 1",
    "distinct PRs 1: same day 0, crossed release 1, delivered later 0, pending 0, unmeasured 0, merged earlier 0",
    "integrations reconcile with release-days.mjs",
    "",
  ].join("\n"));
  assert.doesNotMatch(text, /example-repo|T\d\d:/, "counts only: no names or times");
});

test("AC-1220204-1: the folder's expected result, README command and worked result match the real CLI output", () => {
  const text = run();
  assert.equal(local("expected.txt"), text, "expected.txt is the exact plain-text result");
  const readme = local("README.md");
  assert.ok(readme.includes(`node ${CLI} ${INPUT}`), "the copyable command runs the CLI on the sample");
  const blocks = [...readme.matchAll(/```text\n([\s\S]*?)```/g)].map((m) => m[1]);
  assert.deepEqual(blocks, [text], "one worked result, equal to the CLI output");
  assert.match(readme, /not a measured run/i, "the example says it is synthetic");
  assert.match(input().note, /Synthetic/, "the input says it is synthetic");
});
