// Tests for scripts/lean/specialist-coverage.mjs (#2570): risky changes with a security verdict at their current head.
// Synthetic metadata only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { checkSpecialist } from "../../scripts/lean/specialist-coverage.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/specialist-coverage.mjs", import.meta.url));
const HEAD_A = "a".repeat(40);
const HEAD_B = "b".repeat(40);
const OLD_B = "c".repeat(40);
const HEAD_N = "d".repeat(40);
const verdict = (sha, word = "approve") => ({ body: `Security review: ${word} @ ${sha}\n1. no findings` });

// The three saved fixtures: a current risky verdict, a stale risky verdict, and a normal change with none.
const CURRENT = { number: 101, head: HEAD_A, labels: ["lane:risky"], window: "after", comments: [{ body: "looks fine" }, verdict(HEAD_A)] };
const STALE = { number: 102, head: HEAD_B, labels: ["lane:risky", "priority:p1"], window: "after", comments: [verdict(OLD_B)] };
const NORMAL = { number: 103, head: HEAD_N, labels: ["lane:normal"], window: "after", comments: [] };
const FIXTURES = { prs: [CURRENT, STALE, NORMAL] };

function run(metadata, ...flags) {
  const dir = tmp("onrails-lean-specialist-");
  put(dir, "prs.json", typeof metadata === "string" ? metadata : JSON.stringify(metadata));
  return spawnSync(process.execPath, [SCRIPT, ...flags, join(dir, "prs.json")], { encoding: "utf8", env: safeEnv() });
}

test("AC-2570-1: one current risky verdict, one stale risky verdict and one normal change give one covered of two", () => {
  const out = run(FIXTURES, "--json");
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout);
  assert.deepEqual(r.counts, { changes: 3, notRisky: 1, risky: 2, covered: 1, stale: 1, none: 0 });
  assert.deepEqual(r.stale, [102]);
  assert.deepEqual(r.none, []);
  const text = run(FIXTURES);
  assert.equal(text.status, 0);
  assert.match(text.stdout, /^coverage: 1 of 2 risky changes have a security verdict at their current head$/m);
  assert.doesNotMatch(text.stdout, /#103/);
});

test("a request-changes verdict at the head counts as recorded; a short or mid-comment sha does not", () => {
  const r = checkSpecialist({ prs: [
    { ...CURRENT, comments: [verdict(HEAD_A, "request changes")] },
    { ...STALE, comments: [verdict(HEAD_B.slice(0, 12)), { body: `note\nSecurity review: approve @ ${HEAD_B}` }] },
  ] });
  assert.equal(r.counts.covered, 1);
  assert.deepEqual(r.none, [102]);
});

test("windows with no risky change are unmeasured, never zero", () => {
  const r = checkSpecialist(FIXTURES);
  assert.equal(r.windows.before, "unmeasured");
  assert.deepEqual(r.windows.after, { risky: 2, covered: 1, stale: 1, none: 0 });
  assert.match(run(FIXTURES).stdout, /^before: unmeasured$/m);
});

test("comment text never reaches the output", () => {
  const leaky = { prs: [{ ...STALE, comments: [{ body: "private-project-x token=abc" }] }] };
  const out = run(leaky);
  assert.equal(out.status, 0);
  assert.doesNotMatch(out.stdout, /private-project-x|token=abc/);
  assert.match(out.stdout, /^no verdict: #102$/m);
});

test("bad input exits 2 with a field path, never a value", () => {
  const repeated = run({ prs: [CURRENT, CURRENT] });
  assert.equal(repeated.status, 2);
  assert.match(repeated.stderr, /metadata\.prs\[1\]: repeats metadata\.prs\[0\]/);
  const shortHead = run({ prs: [{ ...CURRENT, head: "abc1234" }] });
  assert.equal(shortHead.status, 2);
  assert.match(shortHead.stderr, /metadata\.prs\[0\]\.head: expected a full 40-hex lowercase sha/);
  assert.doesNotMatch(shortHead.stderr, /abc1234/);
  assert.equal(run({ prs: [{ ...CURRENT, window: "later" }] }).status, 2);
  assert.equal(run("{not json").status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: safeEnv() }).status, 2);
});

test("AC-1220201-2: --cells reports 1 of 2 covered and one stale for the measured window, and the empty window unmeasured", () => {
  const out = run(FIXTURES, "--cells");
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, "pr-security | unmeasured: no risky change | 1 of 2 risky changes covered, 1 stale\nrisky changes with no window, not in the cells: 0\n");
  // Catches counting the stale verdict or including the normal change.
  assert.doesNotMatch(out.stdout, /2 of 2|of 3/);
  const unwindowed = run({ prs: [CURRENT, { ...STALE, window: undefined }, NORMAL] }, "--cells");
  assert.equal(unwindowed.stdout, "pr-security | unmeasured: no risky change | 1 of 1 risky changes covered, 0 stale\nrisky changes with no window, not in the cells: 1\n");
});

test("--cells leaves the default and --json output unchanged", () => {
  assert.equal(JSON.parse(run(FIXTURES, "--json").stdout).noWindow, undefined);
  assert.match(run(FIXTURES).stdout, /^coverage: 1 of 2 risky changes/m);
  assert.equal(run(FIXTURES, "--cells", "--json").status, 2);
});
