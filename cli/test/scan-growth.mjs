import assert from "node:assert/strict";

// A 32x size increase separates linear work (32x) from quadratic work (1024x).
export const SCAN_SMALL_BYTES = 32 * 1024;
export const SCAN_SIZE_FACTOR = 32;
export const CPU_SAMPLES = 5;

/** Converts a CPU usage reading to total microseconds. */
export function cpuMicros(usage = process.cpuUsage) {
  const { user, system } = usage();
  return user + system;
}

function assertCpuTime(label, time) {
  assert.ok(Number.isFinite(time) && time > 0, `${label}: invalid CPU time (${time} µs)`);
}

/** Takes the minimum of five CPU samples per size to reduce noise from JIT and GC. */
export function measureScanGrowth(sample, small, large, baseline) {
  const inputs = { small, large, ...(baseline !== undefined && { baseline }) };
  const times = Object.fromEntries(Object.keys(inputs).map((size) => [size, Infinity]));
  for (let run = 0; run < CPU_SAMPLES; run++) {
    for (const [size, input] of Object.entries(inputs)) {
      const time = sample(input);
      assertCpuTime(`${size} sample`, time);
      times[size] = Math.min(times[size], time);
    }
  }
  return times;
}

function warmedSample(scan, text, now) {
  let count = 1;
  const sample = () => {
    const start = now();
    for (let i = 0; i < count; i++) scan(text);
    return now() - start;
  };
  // A host parser can skip a whole input. Aim for several 1 ms CPU ticks on agentbox,
  // and recheck short batches since a cold scan can be much slower than the warmed path.
  let elapsed = sample();
  while (count < 4096 && (elapsed < 5_000 || (elapsed < 20_000 && sample() < 5_000))) {
    count *= 2;
    elapsed = sample();
  }
  return () => sample() / count;
}

/** Warms both sizes and reports CPU time per scan, including for inputs faster than a clock tick. */
export function measureInProcessScan(scan, small, large, now = () => cpuMicros(process.threadCpuUsage ?? process.cpuUsage)) {
  const smallSample = warmedSample(scan, small, now);
  const largeSample = warmedSample(scan, large, now);
  return measureScanGrowth((sample) => sample(), smallSample, largeSample);
}

/** Checks CPU growth across a 32x size increase and caps the raw large-input CPU time. */
export function assertLinearGrowth(label, { small, large, baseline = 0 }, maxRatio = 150, minNetCpu = 0) {
  assertCpuTime(`${label}, small`, small);
  assertCpuTime(`${label}, large`, large);
  const netSmall = small - baseline;
  const netLarge = large - baseline;
  assert.ok(netSmall > minNetCpu, `${label}, small: ${small} µs is too close to the ${baseline} µs baseline`);
  assert.ok(netLarge > 0, `${label}, large: ${large} µs is at or below the ${baseline} µs baseline`);
  const ratio = netLarge / netSmall;
  // On agentbox with the suite running, the real padding/host scans reached 72.3x
  // and the mixed scans started at 348x. 150x leaves at least twice the room on both sides.
  assert.ok(ratio < maxRatio, `${label}: CPU time grew ${ratio.toFixed(2)}x (${netSmall} to ${netLarge} µs)`);
  assert.ok(large < 4_000_000, `${label}: ${large} µs exceeds the large-input CPU budget`);
}
