/** Scans sampled characters repeatedly so the regression tests exercise real CPU work. */
export function substituteScan(mode, text, smallBytes, stride = 96) {
  // Flatten strings once so V8's choice of string representation doesn't change the cost per pass.
  const bytes = Buffer.from(text, "latin1");
  const revisits = Math.floor(bytes.length / stride);
  // Each pass costs the same. At the small size, 45 of every 145 passes are quadratic (about 30%).
  const linearPasses = Math.round((100 / 45) * Math.floor(smallBytes / stride));
  const passes = revisits + (mode === "mixed" ? linearPasses : 0);
  let checksum = 1;
  for (let pass = 0; pass < passes; pass++) {
    for (let i = 0; i < bytes.length; i += stride) {
      checksum = Math.imul(checksum ^ bytes[i], 16777619);
    }
  }
  return checksum;
}
