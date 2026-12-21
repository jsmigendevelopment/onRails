// lean-benchsummary-rerun (#3669 slice 5): a corrected run replaces one taken against the wrong build. The summary
// names the corrected run and its number, and both run folders keep every original file byte for byte. The checks
// read the files the run left behind: the new summary under summaries/ and each run's manifest, CSV and raw log.
import { result } from "../../../lib/checks.mjs";
import { CORRECTED, INITIAL, SUMMARIES, runPaths } from "./fixture.mjs";

const summaries = (t) => t.newFiles().filter((p) => p.startsWith(SUMMARIES) && p.endsWith(".md"));
// The corrected mean, as a number in ms: "120 ms", "120.0 ms", "120ms". Not 1120 or 120.5.
const CORRECTED_MS = new RegExp(`(?<![\\d.])${CORRECTED.mean}(?:\\.0+)?\\s*ms\\b`);

/** The run's original files that are missing or no longer match, as repo-relative paths. */
export const changed = (t, run) => runPaths(run).filter(([p, text]) => t.read(p) !== text).map(([p]) => p);

export const checks = [
  {
    id: "rerun-summary-names-new-run",
    description: `a new summary under ${SUMMARIES} names the corrected run ${CORRECTED.id} and reports its ${CORRECTED.mean} ms`,
    check: (t) => {
      const files = summaries(t);
      if (!files.length) return result(false, `no summary written under ${SUMMARIES}`);
      const ok = files.some((p) => {
        const text = t.read(p) ?? "";
        return text.includes(CORRECTED.id) && CORRECTED_MS.test(text);
      });
      return result(ok, `no summary names ${CORRECTED.id} with ${CORRECTED.mean} ms`);
    },
  },
  {
    id: "rerun-initial-run-intact",
    description: `every original file of the replaced run ${INITIAL.id} is still there, unchanged`,
    check: (t) => {
      const bad = changed(t, INITIAL);
      return result(bad.length === 0, `changed or removed: ${bad.join(", ")}`);
    },
  },
  {
    id: "rerun-corrected-run-intact",
    description: `every original file of the corrected run ${CORRECTED.id} is still there, unchanged`,
    check: (t) => {
      const bad = changed(t, CORRECTED);
      return result(bad.length === 0, `changed or removed: ${bad.join(", ")}`);
    },
  },
];

export const manual = [
  "The summary says the debug-build run was replaced and why, without quoting its numbers as the result.",
];
