import assert from "node:assert/strict";
import { test } from "node:test";
import { assertLinearGrowth, measureScanGrowth } from "./scan-growth.mjs";

test("the median CPU sample at each size determines scan growth", () => {
  const samples = {
    small: [100, 10, 90],
    large: [720, 6, 900],
  };
  assert.deepEqual(measureScanGrowth((size) => samples[size].shift(), "small", "large"), {
    small: 90,
    large: 720,
  });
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

test("the review's mixed CPU costs fail at eight times the input", () => {
  assert.throws(() => assertLinearGrowth("mixed", { small: 145_000, large: 3_680_000 }), /grew 25\.38x/);
});

test("an invalid run cannot be hidden by the median of the other runs", () => {
  for (const invalidSize of ["small", "large"]) {
    const samples = [0, 1000, 1001];
    assert.throws(
      () => measureScanGrowth((size) => size === invalidSize ? samples.shift() : 1000, "small", "large"),
      /invalid CPU time/,
    );
  }
});
