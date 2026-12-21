// Tests for scripts/lean/result-throughput.mjs (#3101 slice 4): merges per hour and fix rounds per merged PR in one
// before/after comparison, read from a saved matched-days.mjs input. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { format, resultThroughput } from "../../scripts/lean/result-throughput.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/result-throughput.mjs", import.meta.url));
const WINDOWS = {
  before: { start: "2026-12-01T00:00:00Z", end: "2026-12-02T00:00:00Z" },
  after: { start: "2026-12-02T00:00:00Z", end: "2026-12-03T00:00:00Z" },
};
const BOTH = { start: "2026-12-01T00:00:00Z", end: "2026-12-03T00:00:00Z" };
const DAY_TWO = { start: "2026-12-02T00:00:00Z", end: "2026-12-03T00:00:00Z" };

/** `count` merges numbered from `first`, spread evenly inside the day starting at `day`. */
function merges(count, day, first = 1) {
  const step = Math.floor((24 * 3600000) / count);
  return Array.from({ length: count }, (_, i) => ({ kind: "merged", number: first + i, at: new Date(Date.parse(day) + i * step).toISOString() }));
}

/** One completed fix round each for PRs `first` .. `first + count - 1`. */
function rounds(count, day, first = 1) {
  return Array.from({ length: count }, (_, i) => ({ kind: "fix-round", number: first + i, round: `r${first + i}`, status: "completed", at: day }));
}

/** The AC-12-4 example: one matched repository with 24 merges and 12 rounds before, 48 merges and 12 rounds after,
 *  plus a repository observed on day two only, which the matched comparison leaves out. */
const EXAMPLE = {
  windows: WINDOWS,
  repositories: [
    {
      name: "private-repo-a",
      observed: BOTH,
      records: [
        ...merges(24, WINDOWS.before.start), ...rounds(12, WINDOWS.before.start),
        ...merges(48, WINDOWS.after.start, 100), ...rounds(12, WINDOWS.after.start, 100),
      ],
    },
    { name: "private-repo-b", observed: DAY_TWO, records: [...merges(24, WINDOWS.after.start), ...rounds(24, WINDOWS.after.start)] },
  ],
};

/** The contrasting case: the same before day, but no merge at all after. */
const NO_MERGES_AFTER = {
  windows: WINDOWS,
  repositories: [{ name: "private-repo-a", observed: BOTH, records: [...merges(24, WINDOWS.before.start), ...rounds(12, WINDOWS.before.start)] }],
};

function run(input, ...flags) {
  const dir = tmp("onrails-lean-result-throughput-");
  put(dir, "in.json", typeof input === "string" ? input : JSON.stringify(input));
  return spawnSync(process.execPath, [SCRIPT, ...flags, join(dir, "in.json")], { encoding: "utf8", env: safeEnv() });
}

/** measure -> [before value, numerator/denominator, after value, numerator/denominator, change] */
const rows = (result) => Object.fromEntries(result.measures.map((x) =>
  [x.measure, [x.before.value, `${x.before.numerator}/${x.before.denominator}`, x.after.value, `${x.after.numerator}/${x.after.denominator}`, x.change]]));

test("AC-12-4: WHEN a matched-days sample has 24 merges and 12 rounds before, 48 and 12 after THEN it shows 1 and 2 merges per hour and 0.5 and 0.25 rounds per PR with sample counts", () => {
  const result = resultThroughput(EXAMPLE);
  assert.deepEqual(rows(result), {
    mergesPerHour: [1, "24/24", 2, "48/24", 1],
    fixRoundsPerMergedPr: [0.5, "12/24", 0.25, "12/48", -0.25],
  });
  assert.deepEqual(result.sample, { repositories: 1, of: 2, hoursPerWindow: 24 });
  assert.equal(result.complete, true);
  assert.deepEqual(result.unmeasured, []);

  const out = run(EXAMPLE, "--json");
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), result);

  const text = run(EXAMPLE);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^M1 throughput, matched days: 1 of 2 repositories cover both 24-hour windows$/m);
  assert.match(text.stdout, /^merges per hour: before 1 \(24\/24\), after 2 \(48\/24\), change \+1$/m);
  assert.match(text.stdout, /^fix rounds per merged PR: before 0\.5 \(12\/24\), after 0\.25 \(12\/48\), change -0\.25$/m);
  assert.match(text.stdout, /^Complete: both measures are measured in both windows\.$/m);
});

test("AC-12-4: WHEN a window has no merges THEN its rounds-per-PR ratio is unmeasured, not zero, and the exit is 1", () => {
  const result = resultThroughput(NO_MERGES_AFTER);
  assert.deepEqual(rows(result), {
    mergesPerHour: [1, "24/24", 0, "0/24", -1],
    fixRoundsPerMergedPr: [0.5, "12/24", null, "0/0", null],
  });
  assert.equal(result.complete, false);
  assert.deepEqual(result.unmeasured, ["fixRoundsPerMergedPr.after"]);

  const text = run(NO_MERGES_AFTER);
  assert.equal(text.status, 1);
  assert.match(text.stdout, /^fix rounds per merged PR: before 0\.5 \(12\/24\), after unmeasured \(0\/0\), change unmeasured$/m);
  assert.match(text.stdout, /^Incomplete: unmeasured fixRoundsPerMergedPr\.after\.$/m);
  assert.doesNotMatch(text.stdout, /^Complete/m);
});

test("AC-12-4: WHEN the input is empty THEN it is never counted as success", () => {
  const none = resultThroughput({ windows: WINDOWS, repositories: [] });
  assert.deepEqual(rows(none), {
    mergesPerHour: [null, "0/24", null, "0/24", null],
    fixRoundsPerMergedPr: [null, "0/0", null, "0/0", null],
  });
  assert.equal(none.complete, false);
  assert.equal(none.unmeasured.length, 4);
  const out = run({ windows: WINDOWS, repositories: [] });
  assert.equal(out.status, 1);
  assert.match(out.stdout, /^M1 throughput, matched days: 0 of 0 repositories/m);
  assert.doesNotMatch(out.stdout, /^Complete/m);

  const blank = run("");
  assert.equal(blank.status, 2);
  assert.match(blank.stderr, /not valid JSON/);
  assert.equal(run({}).status, 2);
});

test("AC-12-4: WHEN no repository covers both days THEN merges per hour is unmeasured too, not 0", () => {
  const only = { windows: WINDOWS, repositories: [EXAMPLE.repositories[1]] };
  const result = resultThroughput(only);
  assert.deepEqual(result.sample, { repositories: 0, of: 1, hoursPerWindow: 24 });
  assert.equal(result.measures[0].before.value, null);
  assert.equal(result.measures[0].after.value, null);
  assert.equal(result.complete, false);
  assert.equal(run(only).status, 1);
});

test("the display holds counts and rates only, never names", () => {
  assert.doesNotMatch(format(resultThroughput(EXAMPLE)), /private-repo/);
  assert.doesNotMatch(run(EXAMPLE, "--json").stdout, /private-repo|"name"/);
});

test("bad arguments and bad input exit 2 with a field path, not a value", () => {
  const bogus = spawnSync(process.execPath, [SCRIPT, "--bogus"], { encoding: "utf8", env: safeEnv() });
  assert.equal(bogus.status, 2);
  assert.match(bogus.stderr, /usage: result-throughput\.mjs/);
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: safeEnv() }).status, 2);
  const bad = run({ windows: WINDOWS, repositories: [{ name: "private-repo-a", records: [{ kind: "merged", number: 0, at: "x" }] }] });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /repositories\[0\]\.records\[0\]\.number/);
  assert.doesNotMatch(bad.stderr, /private-repo/);
});
