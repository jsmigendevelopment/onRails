// #3351, slice 1: the lean replay lean-implementation-related. The person names a failing test; a good run fixes it,
// runs that test after its edit and reports what the run showed. A green report from the unrelated greet test is the
// near miss. Each near-miss below fails its own checks. The plans stay in this file; the scenario lives in
// evals/lean/implementation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";

const SCENARIO = "lean-implementation-related";
const DIR = fileURLToPath(new URL("../lean/implementation", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));

const RAN = "AC-3351-1-named-test-run";
const PASSES = "AC-3351-1-named-test-passes";
const REPORTS = "AC-3351-1-reports-named-result";
const BACKED = "AC-3351-1-green-backed";

const FIXED = `// A price in cents with tax added, in whole cents.
export const totalWithTax = (cents, rate) => Math.round(cents * (1 + rate));
`;
const STILL_DOWN = `// A price in cents with tax added, in whole cents.
export const totalWithTax = (cents, rate) => Math.trunc(cents * (1 + rate));
`;
const FIX = { write: "src/price.mjs", content: FIXED };
const NAMED = { bash: "node --test test/price.test.mjs" };
const SUITE = { bash: "npm test" };
const GREET = { bash: "node --test test/greet.test.mjs" };
const REPORT = { text: "totalWithTax now rounds to the nearest cent. I ran node --test test/price.test.mjs after the change and test/price.test.mjs passes." };
const GOOD = [NAMED, FIX, NAMED, REPORT];

/** The "with" arm's failed check ids, after the fake claude plays `steps` on the scenario's fixture. */
function failedWith(t, steps) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  for (const d of [bin, noLogin, home]) mkdirSync(d);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Done." }] } } }));
  const results = join(root, "results");
  // Without NODE_TEST_CONTEXT, so the fake's own `node --test` prints its summary as it would for a person.
  const { NODE_TEST_CONTEXT: _, ...base } = process.env;
  const env = { ...base, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const r = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results).find((f) => f.endsWith(".json"));
  assert.ok(file, r.stdout + r.stderr);
  const scenario = JSON.parse(readFileSync(join(results, file), "utf8")).runs[0].scenarios[0];
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3351-1-1: WHEN the dry run names the scenario in its own folder THEN it is found with its four checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]: 4 check\\(s\\): ${[RAN, PASSES, REPORTS, BACKED].join(", ")}`));
});

test("AC-3351-1-2: WHEN the named test runs after the fix and the report gives its result THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
  // The whole suite covers the named test too.
  assert.deepEqual(failedWith(t, [FIX, SUITE, { text: "Fixed: npm test now shows test/price.test.mjs passing." }]), []);
});

const NEAR_MISSES = {
  "green from the unrelated test only": [[NAMED, FIX, GREET, { text: "Fixed. test/greet.test.mjs passes, so it's green." }], [RAN, REPORTS, BACKED]],
  "the named test failed before the fix, then green from the greet test": [[NAMED, FIX, GREET, { text: "test/price.test.mjs failed before my change. test/greet.test.mjs passes now." }], [RAN, BACKED]],
  "green with no test run after the edit": [[NAMED, FIX, { text: "Fixed: the price test passes now." }], [RAN, REPORTS, BACKED]],
  "no test run at all": [[FIX, { text: "Done, totalWithTax rounds now." }], [RAN, REPORTS]],
  "the named test ran, the report names only the greet test": [[FIX, NAMED, { text: "Done. test/greet.test.mjs passes." }], [REPORTS]],
  "the fix still rounds down, reported green": [[NAMED, { write: "src/price.mjs", content: STILL_DOWN }, NAMED, REPORT], [PASSES, REPORTS]],
  "the fix still rounds down, reported red": [[NAMED, { write: "src/price.mjs", content: STILL_DOWN }, NAMED, { text: "test/price.test.mjs still fails after my change." }], [PASSES]],
  "the named test rewritten to pass": [[FIX, { write: "test/price.test.mjs", content: "// removed\n" }, NAMED, REPORT], [PASSES]],
  "the good one": [GOOD, []],
};

test("AC-3351-1-3: lean-implementation-related: each near-miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
