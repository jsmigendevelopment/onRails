import assert from "node:assert/strict";

/** Converts a CPU usage reading to total microseconds. */
export function cpuMicros(usage = process.cpuUsage) {
  const { user, system } = usage();
  return user + system;
}

function assertCpuTime(label, time) {
  assert.ok(Number.isFinite(time) && time > 0, `${label}: invalid CPU time (${time} µs)`);
}

/** Takes the median of three CPU samples per size so that one noisy run can't set the ratio. */
export function measureScanGrowth(sample, small, large) {
  const smallTimes = [];
  const largeTimes = [];
  for (let run = 0; run < 3; run++) {
    const smallTime = sample(small);
    assertCpuTime("small sample", smallTime);
    const largeTime = sample(large);
    assertCpuTime("large sample", largeTime);
    smallTimes.push(smallTime);
    largeTimes.push(largeTime);
  }
  const median = (times) => times.sort((a, b) => a - b)[1];
  return { small: median(smallTimes), large: median(largeTimes) };
}

/** Warms both sizes before timing a scan in the current process. */
export function measureInProcessScan(scan, small, large) {
  scan(small);
  scan(large);
  return measureScanGrowth((text) => {
    const start = cpuMicros();
    scan(text);
    return cpuMicros() - start;
  }, small, large);
}

/** Checks CPU growth across an eightfold size increase, with an absolute large-input budget. */
export function assertLinearGrowth(label, { small, large }) {
  assertCpuTime(`${label}, small`, small);
  assertCpuTime(`${label}, large`, large);
  const ratio = large / small;
  // Concurrent fixture runs on agentbox reached 13.70x for real scans. The closest
  // mixed substitute was the shell CLI at 18.96x. 16x leaves room on both sides.
  assert.ok(ratio < 16, `${label}: CPU time grew ${ratio.toFixed(2)}x (${small} to ${large} µs)`);
  assert.ok(large < 4_000_000, `${label}: ${large} µs exceeds the large-input CPU budget`);
}
