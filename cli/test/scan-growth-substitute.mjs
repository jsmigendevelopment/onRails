const STRIDE = 48;
const SMALL_BYTES = 128 * 1024;
// Each pass does the same work. At 128 KiB the quadratic passes are about 30% of the mixed work.
const LINEAR_PASSES = Math.round((100 / 45) * (SMALL_BYTES / STRIDE));

/** Scans sampled characters repeatedly so the regression tests exercise real CPU work. */
export function substituteScan(mode, text) {
  const revisits = Math.floor(text.length / STRIDE);
  const passes = revisits + (mode === "mixed" ? LINEAR_PASSES : 0);
  let checksum = 1;
  for (let pass = 0; pass < passes; pass++) {
    for (let i = 0; i < text.length; i += STRIDE) {
      checksum = Math.imul(checksum ^ text.charCodeAt(i), 16777619);
    }
  }
  return checksum;
}
