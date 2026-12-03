// Tests for fix-round-charge.mjs (#1258, part of #1200): how many review rounds a failing gate run costs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const { fixRoundCharge } = await import(
  fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/fix-round-charge.mjs", import.meta.url))
);

const A = { test: "test/a.test.mjs > a works", signature: "sigA" };
const B = { test: "test/b.test.mjs > b works", signature: "sigB" };
const A2 = { test: A.test, signature: "other" };
const run = (sha, failures, extra = {}) => ({ sha, complete: true, failures, ...extra });
const charge = (main, head, mainExtra, headExtra) =>
  fixRoundCharge({ main: run("m1", main, mainExtra), head: run("h1", head, headExtra) });
const INCONCLUSIVE = { rounds: 0, reason: "inconclusive", repairLink: null, headCaused: [] };

test("AC-1258-1: WHEN head's failures equal main's THEN zero rounds and a repair link", () => {
  assert.deepEqual(charge([A], [A]), {
    rounds: 0,
    reason: "inherited",
    repairLink: { mainSha: "m1", headSha: "h1" },
    headCaused: [],
  });
});

test("AC-1258-1: WHEN a duplicated failure appears twice on both sides THEN zero rounds", () => {
  const got = charge([A, A], [A, A]);
  assert.equal(got.rounds, 0);
  assert.ok(got.repairLink);
});

test("AC-1258-1: WHEN the same failures come in another order THEN zero rounds", () => {
  assert.equal(charge([A, B], [B, A]).rounds, 0);
});

test("AC-1258-1: WHEN head fixed one of main's failures THEN zero rounds and a repair link", () => {
  const got = charge([A, B], [A]);
  assert.equal(got.rounds, 0);
  assert.deepEqual(got.repairLink, { mainSha: "m1", headSha: "h1" });
});

test("AC-1258-1: WHEN both runs are green THEN zero rounds and no repair link", () => {
  assert.deepEqual(charge([], []), { rounds: 0, reason: "inherited", repairLink: null, headCaused: [] });
});

test("AC-1258-2: WHEN head has a failure main lacks THEN one round", () => {
  assert.deepEqual(charge([], [A]), { rounds: 1, reason: "head-caused", repairLink: null, headCaused: [A] });
});

test("AC-1258-2: WHEN head has one more occurrence of a shared failure THEN one round", () => {
  const got = charge([A], [A, A]);
  assert.equal(got.rounds, 1);
  assert.deepEqual(got.headCaused, [A]);
});

test("AC-1258-2: WHEN head has a third occurrence of a twice-failing test THEN one round for the extra one", () => {
  const got = charge([A, A], [A, A, A]);
  assert.equal(got.rounds, 1);
  assert.deepEqual(got.headCaused, [A]);
});

test("AC-1258-2: WHEN head fails a different test THEN one round", () => {
  assert.equal(charge([A], [B]).rounds, 1);
});

test("AC-1258-2: WHEN the same test fails with another signature THEN one round", () => {
  assert.equal(charge([A], [A2]).rounds, 1);
});

test("AC-1258-2: WHEN failures are mixed THEN one round, naming only the head-caused part", () => {
  const got = charge([A], [A, B]);
  assert.equal(got.rounds, 1);
  assert.deepEqual(got.headCaused, [B]);
  assert.equal(got.repairLink, null);
});

test("AC-1258-3: WHEN main's list is not complete THEN zero rounds and inconclusive", () => {
  assert.deepEqual(charge([A], [A], { complete: false }), INCONCLUSIVE);
});

test("AC-1258-3: WHEN head's list is not complete THEN zero rounds and inconclusive", () => {
  assert.deepEqual(charge([A], [A], {}, { complete: false }), INCONCLUSIVE);
});

test("AC-1258-3: WHEN complete is missing or only truthy THEN inconclusive", () => {
  assert.deepEqual(charge([A], [A], { complete: undefined }), INCONCLUSIVE);
  assert.deepEqual(charge([A], [A], {}, { complete: "true" }), INCONCLUSIVE);
});

test("AC-1258-3: WHEN a head failure has no signature THEN inconclusive", () => {
  assert.deepEqual(charge([A], [{ test: A.test }]), INCONCLUSIVE);
  assert.deepEqual(charge([A], [{ test: A.test, signature: "" }]), INCONCLUSIVE);
});

test("AC-1258-3: WHEN a main failure has no signature THEN inconclusive", () => {
  assert.deepEqual(charge([{ test: A.test }], [A]), INCONCLUSIVE);
});

test("AC-1258-3: WHEN a sha is missing or empty THEN inconclusive", () => {
  assert.deepEqual(charge([A], [A], { sha: undefined }), INCONCLUSIVE);
  assert.deepEqual(charge([A], [A], {}, { sha: undefined }), INCONCLUSIVE);
  assert.deepEqual(charge([A], [A], {}, { sha: "" }), INCONCLUSIVE);
});

test("AC-1258-3: WHEN failures is not a list, or a run or the input is missing THEN inconclusive", () => {
  assert.deepEqual(charge([A], [A], {}, { failures: "A" }), INCONCLUSIVE);
  assert.deepEqual(fixRoundCharge({ main: run("m1", []) }), INCONCLUSIVE);
  assert.deepEqual(fixRoundCharge({ head: run("h1", []) }), INCONCLUSIVE);
  assert.deepEqual(fixRoundCharge(), INCONCLUSIVE);
});

test("AC-1258-3: WHEN a list is incomplete and head also looks worse THEN inconclusive, not a round", () => {
  assert.deepEqual(charge([], [A], { complete: false }), INCONCLUSIVE);
});

test("AC-1258-2: WHEN it runs THEN the inputs are left as they were", () => {
  const input = { main: run("m1", [A]), head: run("h1", [A, B]) };
  const copy = structuredClone(input);
  fixRoundCharge(input);
  assert.deepEqual(input, copy);
});
