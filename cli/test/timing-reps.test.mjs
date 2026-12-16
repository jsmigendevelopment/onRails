// #1356: a clock that reads 0 for a short check must never turn into an endless repeat count.
import { test } from "node:test";
import assert from "node:assert/strict";
import { repsFor } from "./timing-reps.mjs";

/** A fake `readOne` that gives `readings` in order, then `rest`, and keeps the `n` of each call. */
function clock(readings, rest) {
  const calls = [];
  const readOne = (n) => {
    calls.push(n);
    return calls.length <= readings.length ? readings[calls.length - 1] : rest;
  };
  return { calls, readOne };
}

test("AC-1356-1: WHEN every reading is 0 THEN the count is 400, after reading at n = 1, 2, 4, 8, 16 and 32", async () => {
  const { calls, readOne } = clock([], 0);
  assert.equal(await repsFor(readOne, 150), 400);
  assert.deepEqual(calls, [1, 1, 1, 2, 4, 8, 16, 32]);
});

test("AC-1356-2: WHEN the first three readings are 0 and a later one is above 0 THEN the count comes from that reading, capped at 400", async () => {
  const next = clock([0, 0, 0, 2], 5);
  assert.equal(await repsFor(next.readOne, 150), 75);
  assert.deepEqual(next.calls, [1, 1, 1, 2]);
  const last = clock([0, 0, 0, 0, 0, 0, 0, 3], 5);
  assert.equal(await repsFor(last.readOne, 150), 50);
  assert.deepEqual(last.calls, [1, 1, 1, 2, 4, 8, 16, 32]);
  assert.equal(await repsFor(clock([0, 0, 0, 0.001], 5).readOne, 150), 400);
});

test("AC-1356-3: WHEN the readings are 2, 3 and 2.5 ms THEN the count is 75 for a target of 150 and 19 for 37.5", async () => {
  for (const [target, count] of [[150, 75], [37.5, 19]]) {
    const { calls, readOne } = clock([2, 3, 2.5], 1);
    assert.equal(await repsFor(readOne, target), count);
    assert.deepEqual(calls, [1, 1, 1]);
  }
});

test("AC-1356-4: WHEN a reading is NaN, negative or Infinity THEN it is treated as no reading", async () => {
  for (const bad of [NaN, -1, Infinity, -Infinity]) {
    const always = clock([], bad);
    assert.equal(await repsFor(always.readOne, 150), 400, `every reading ${bad}`);
    assert.deepEqual(always.calls, [1, 1, 1, 2, 4, 8, 16, 32], `every reading ${bad}`);
    // Bad at n = 1 and again at n = 2: the count comes from the first real reading, at n = 4.
    const later = clock([bad, bad, bad, bad, 2], 5);
    assert.equal(await repsFor(later.readOne, 150), 75, `${bad}, then 2 ms`);
    assert.deepEqual(later.calls, [1, 1, 1, 2, 4], `${bad}, then 2 ms`);
    // One bad reading among the first three never sets the count.
    assert.equal(await repsFor(clock([bad, 2, 2], 2).readOne, 150), 75, `${bad} beside 2 ms`);
  }
});
