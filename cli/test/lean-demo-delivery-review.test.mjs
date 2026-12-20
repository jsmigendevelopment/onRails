// #3342 slice 4: the m1-delivery-review example runs the real observed-reviews CLI on a saved review sample and keeps
// a recorded verdict and a review without any verdict as two distinct outcomes in the observed totals.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const DIR = "scripts/lean/examples/m1-delivery-review";
const CLI = "scripts/lean/observed-reviews.mjs";
const SAMPLE = `${DIR}/sample.json`;

// Worked out by hand from sample.json, not from the CLI: both requests are complete (measured 2); request 0 has the
// reviewer's unedited `Code review: approve @ <its sha>` two hours in (covered); request 1 has only a comment with no
// verdict line (none). Nothing is stale, untimely, not independent or unavailable.
const EXPECTED = {
  counts: { requests: 2, unavailable: 0, measured: 2, covered: 1, stale: 0, untimely: 0, notIndependent: 0, none: 1 },
  requests: { covered: [0], stale: [], untimely: [], notIndependent: [], none: [1], unavailable: [] },
  verdictsSupplied: true,
};

const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: "utf8", env: safeEnv() });

test("AC-3342-4: a recorded verdict and a review without any verdict stay distinct in the observed totals", () => {
  const before = readFileSync(`${ROOT}/${SAMPLE}`, "utf8");
  const res = run("--json", SAMPLE);
  assert.equal(res.status, 0, res.stderr);
  const result = JSON.parse(res.stdout);
  assert.deepEqual(result, EXPECTED);
  assert.notEqual(result.counts.covered, result.counts.measured, "counting every review comment as a verdict covers both");
  assert.equal(result.counts.covered + result.counts.none, result.counts.measured, "an outcome was dropped or merged");
  assert.equal(readFileSync(`${ROOT}/${SAMPLE}`, "utf8"), before, "the sample was changed");
});

test("the README's command and worked result match the real CLI", () => {
  const readme = readFileSync(`${ROOT}/${DIR}/README.md`, "utf8");
  assert.ok(readme.includes(`node ${CLI} ${SAMPLE}`), "the copyable command is missing");
  const res = run(SAMPLE);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^requests 2, unavailable 0, measured 2, covered 1 of 2$/m);
  assert.match(res.stdout, /^stale 0, untimely 0, not independent 0, none 1$/m);
  for (const line of res.stdout.trim().split("\n")) assert.ok(readme.includes(line), `worked result lacks: ${line}`);
  for (const leak of ["demo-builder", "demo-reviewer", "1111111111", "Looks fine"]) {
    assert.ok(!res.stdout.includes(leak), `"${leak}" leaked`);
  }
});
