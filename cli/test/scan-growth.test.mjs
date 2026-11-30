import assert from "node:assert/strict";
import { test } from "node:test";
import { assertLinearGrowth, measureInProcessScan, measureScanGrowth } from "./scan-growth.mjs";

test("the minimum of five CPU samples at each size determines scan growth", () => {
  const samples = {
    small: [100, 110, 90, 80, 10],
    large: [720, 820, 900, 6, 910],
  };
  assert.deepEqual(measureScanGrowth((size) => samples[size].shift(), "small", "large"), {
    small: 10,
    large: 6,
  });
  assert.deepEqual(samples, { small: [], large: [] });
});

test("both sizes reject a non-positive or non-finite CPU sample", () => {
  for (const invalid of [0, -1, NaN, Infinity, -Infinity]) {
    assert.throws(() => assertLinearGrowth("small", { small: invalid, large: 2000 }), /invalid CPU time/);
    assert.throws(() => assertLinearGrowth("large", { small: 1000, large: invalid }), /invalid CPU time/);
  }
});

test("the absolute CPU limit rejects a slow scan even with linear growth", () => {
  assert.throws(() => assertLinearGrowth("slow", { small: 550_000, large: 4_400_000 }), /CPU budget/);
});

test("growth at 32 times the input accepts the measured real ceiling and rejects the review's mixed CPU costs", () => {
  assert.doesNotThrow(() => assertLinearGrowth("real", { small: 10_000, large: 723_000 }));
  assert.throws(() => assertLinearGrowth("mixed", { small: 145_000, large: 49_280_000 }), /grew 339\.86x/);
});

test("an invalid run at either size cannot be hidden by the other samples", () => {
  for (const invalidSize of ["small", "large", "baseline"]) {
    for (const invalid of [0, -1, NaN, Infinity, -Infinity]) {
      for (const index of [0, 4]) {
        const samples = [1000, 1001, 1002, 1003, 1004];
        samples[index] = invalid;
        assert.throws(
          () => measureScanGrowth((size) => size === invalidSize ? samples.shift() : 1000, "small", "large", "baseline"),
          /invalid CPU time/,
        );
      }
    }
  }
});

test("the CLI subtracts the minimum of five baseline samples from both sizes and keeps the raw CPU cap", () => {
  const baseline = [8500, 8100, 8200, 8000, 8300];
  const timings = measureScanGrowth((size) => size === "baseline" ? baseline.shift() : size, 10_000, 608_000, "baseline");
  assert.deepEqual(baseline, []);
  assert.throws(() => assertLinearGrowth("mixed", timings, 150), /grew 300\.00x/);
  assert.throws(() => assertLinearGrowth("slow", { small: 150_000, large: 4_005_000, baseline: 10_000 }, 150), /CPU budget/);
});

test("the CLI rejects adjusted CPU durations that are invalid or too close to the baseline", () => {
  const timings = { small: 10_000, large: 48_000, baseline: 8000 };
  for (const small of [8000, 7999, 8001]) {
    assert.throws(() => assertLinearGrowth("noise", { ...timings, small }, 150, 1000), /small.*baseline/);
  }
  assert.throws(() => assertLinearGrowth("bad large", { ...timings, large: 7999 }, 150, 1000), /large.*baseline/);
});

test("a scan that can finish within a clock tick is timed in batches and reported per scan", () => {
  let elapsed = 0;
  const clock = () => Math.floor(elapsed / 1000) * 1000;
  const { small, large } = measureInProcessScan((cost) => { elapsed += cost; }, 100, 3200, clock);
  assert.ok(small > 90 && small < 110, `small: ${small} µs`);
  assert.ok(large > 2800 && large < 3600, `large: ${large} µs`);
});
