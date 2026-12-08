// #1356: above the counts a fine clock gives (up to about 350), and far below one that could hang a test.
const MAX_REPS = 400;
const MAX_CHECKS = 32;
const isReading = (ms) => Number.isFinite(ms) && ms > 0;

/**
 * How many checks in a row last about `targetMs`, from 1 to 400. `readOne(n)` gives the time in ms for one check,
 * measured over `n` checks. A coarse CPU clock can read 0 for a short check, so it then measures over more of them.
 */
export async function repsFor(readOne, targetMs) {
  let one = Math.min(await readOne(1), await readOne(1), await readOne(1));
  for (let n = 2; !isReading(one) && n <= MAX_CHECKS; n *= 2) one = await readOne(n);
  if (!isReading(one)) return MAX_REPS;
  return Math.min(MAX_REPS, Math.max(1, Math.ceil(targetMs / one)));
}
