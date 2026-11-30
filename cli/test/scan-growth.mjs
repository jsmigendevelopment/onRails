import assert from "node:assert/strict";

function cpuMicros() {
  const { user, system } = process.cpuUsage();
  return user + system;
}

/** Measures the same scan at two sizes, excluding time spent waiting to be scheduled. */
export function measureScanGrowth(scan, small, large, now = cpuMicros) {
  // Warm lazy scanner setup, then take the faster of two runs at each size to reduce GC noise.
  scan(small);
  const time = (text) => {
    const start = now();
    scan(text);
    return now() - start;
  };
  let smallTime = Infinity;
  let largeTime = Infinity;
  for (let sample = 0; sample < 2; sample++) {
    smallTime = Math.min(smallTime, time(small));
    largeTime = Math.min(largeTime, time(large));
  }
  return { small: smallTime, large: largeTime };
}

/** Checks that four times the input costs less than 8x the CPU time. */
export function assertLinearGrowth(label, { small, large }) {
  const ratio = large / small;
  assert.ok(small > 0 && ratio < 8, `${label}: CPU time grew ${ratio.toFixed(2)}x (${small} to ${large} µs)`);
}
