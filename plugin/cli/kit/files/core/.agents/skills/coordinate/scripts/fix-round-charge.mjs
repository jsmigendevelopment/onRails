// How many review rounds a failing gate run costs (#1258, part of #1200). Pure: no Git, no files, no network.
// It takes the COMPLETE failure lists of main and of the head, never a subset the caller chose, so a new
// failure can't be hidden. An entry is { test: "<testPath> > <full test name>", signature }. Entries are
// counted as a multiset keyed on test and signature.
//   head has a failure main lacks, or one more occurrence of a shared one -> 1 round (head-caused)
//   head's failures are a sub-multiset of main's, same signatures          -> 0 rounds, a repair link
//   a list not marked complete, a missing signature or a missing sha        -> 0 rounds, inconclusive
// An inherited failure never authorizes a merge: the gate's merge rules stay as they are.

const text = (value) => typeof value === "string" && value.length > 0;
const keyOf = (entry) => JSON.stringify([entry.test, entry.signature]);

/** True when `run` is `{ sha, complete: true, failures }` and every failure has a test and a signature. */
function usable(run) {
  return (
    run !== null &&
    typeof run === "object" &&
    text(run.sha) &&
    run.complete === true &&
    Array.isArray(run.failures) &&
    run.failures.every((f) => f !== null && typeof f === "object" && text(f.test) && text(f.signature))
  );
}

/** Failures of `head` beyond main's counts, in head's order. */
function surplus(main, head) {
  const left = new Map();
  for (const f of main) left.set(keyOf(f), (left.get(keyOf(f)) ?? 0) + 1);
  return head.filter((f) => {
    const n = left.get(keyOf(f)) ?? 0;
    left.set(keyOf(f), n - 1);
    return n <= 0;
  });
}

/** Rounds to charge for a failing run: { rounds, reason, repairLink, headCaused }. */
export function fixRoundCharge(runs) {
  const { main, head } = runs ?? {};
  if (!usable(main) || !usable(head)) return { rounds: 0, reason: "inconclusive", repairLink: null, headCaused: [] };
  const headCaused = surplus(main.failures, head.failures).map((f) => ({ test: f.test, signature: f.signature }));
  if (headCaused.length > 0) return { rounds: 1, reason: "head-caused", repairLink: null, headCaused };
  // Nothing to repair when head fails nothing at all.
  const repairLink = head.failures.length > 0 ? { mainSha: main.sha, headSha: head.sha } : null;
  return { rounds: 0, reason: "inherited", repairLink, headCaused };
}
