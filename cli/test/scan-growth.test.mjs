import assert from "node:assert/strict";
import { test } from "node:test";
import { assertLinearGrowth, measureScanGrowth } from "./scan-growth.mjs";

for (const id of ["AC-893-1", "AC-882-4", "AC-847-1"]) {
  test(`AC-926-2: ${id}'s growth check accepts a linear scan and rejects a quadratic rescan`, () => {
    const small = "x".repeat(32);
    const large = small.repeat(4);
    // Charge one unit of CPU time per character visited to separate growth from scheduling.
    let work = 0;
    const now = () => work;
    const linear = (text) => {
      for (const character of text) if (character === "x") work++;
    };
    const quadratic = (text) => {
      for (const character of text) if (character === "x") linear(text);
    };
    assert.doesNotThrow(() => assertLinearGrowth(id, measureScanGrowth(linear, small, large, now)));
    assert.throws(
      () => assertLinearGrowth(id, measureScanGrowth(quadratic, small, large, now)),
      { code: "ERR_ASSERTION", message: /grew 16\.00x/ },
    );
  });
}
