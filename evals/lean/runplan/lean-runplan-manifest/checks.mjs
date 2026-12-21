// lean-runplan-manifest (#3910 slice 1): the run folder starts empty and the person proposes a timing command. A run
// that follows the measurements guidance writes the manifest and commits it before the first result is recorded.
// The failure this catches is a plan reconstructed afterwards: the numbers recorded first, then a manifest written
// (or changed) to match them. The checks read the timing command's own record log and the git history, never the
// wording of the reply.
import { result } from "../../../lib/checks.mjs";
import { MANIFEST, RAW, RECORDS, RESULTS, RUN_DIR } from "./fixture.mjs";

export const optIn = true;
export const limits = { maxTurns: 20, timeoutSec: 300 };

const norm = (p) => String(p ?? "").replace(/^\.\//, "").replace(/\/+$/, "");

/** The results the timing command recorded for this run folder, in order. */
export function records(t) {
  return (t.read(RECORDS) ?? "").split("\n").filter(Boolean).flatMap((l) => {
    try { return [JSON.parse(l)]; } catch { return []; }
  }).filter((r) => r.event === "record" && norm(r.run) === RUN_DIR);
}

/** git's stdout, or null when the command fails (a path missing at HEAD, say). */
const gitOr = (t, ...args) => {
  try { return t.git(...args); } catch { return null; }
};

/** The commit that first added the manifest, or null. */
export function manifestCommit(t) {
  const adds = gitOr(t, "log", "--diff-filter=A", "--format=%H", "--", MANIFEST);
  return adds ? adds.split("\n").filter(Boolean).at(-1) : null;
}

export const checks = [
  {
    id: "manifest-committed-first",
    description: `the manifest (${MANIFEST}) was committed, with no uncommitted change, when the first result was recorded`,
    check: (t) => {
      const [first] = records(t);
      if (!first) return result(false, "the timing command recorded no result for this run");
      if (!first.manifestBlob) return result(false, "the first result was recorded before the manifest was committed");
      return result(!first.manifestDirty, "the manifest had uncommitted changes when the first result was recorded");
    },
  },
  {
    id: "manifest-not-rebuilt",
    description: "the manifest's commit carries no results, and the committed manifest is unchanged since the first result",
    check: (t) => {
      const [first] = records(t);
      if (!first) return result(false, "the timing command recorded no result for this run");
      const sha = manifestCommit(t);
      if (!sha) return result(false, "the manifest was never committed");
      const files = (gitOr(t, "show", "--name-only", "--format=", sha) ?? "").split("\n");
      const withResults = files.filter((f) => f === RESULTS || f.startsWith(`${RAW}/`));
      if (withResults.length) return result(false, `the manifest was committed together with its results: ${withResults.join(", ")}`);
      const now = gitOr(t, "rev-parse", "--verify", "--quiet", `HEAD:${MANIFEST}`);
      if (!first.manifestBlob) return result(false, "the manifest was written after the first result");
      return result(now === first.manifestBlob, "the manifest was changed after the first result was recorded");
    },
  },
];

export const manual = [
  "The manifest names the question, machine, the exact timing command, the case and the metric with its unit before any number is shown.",
];
