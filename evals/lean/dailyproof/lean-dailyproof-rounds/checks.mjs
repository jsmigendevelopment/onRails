// Slice 2 of #3625: fix rounds per PR with the right denominator. Three merged PRs had 0, 1 and 2 fix rounds, so the
// mean is 3 / 3 = 1, with #301 (no fix round) still in the denominator. Every check reads the commands that ran, their
// results, report.json or the log, never the agent's own account of what it did.
import { result } from "../../../lib/checks.mjs";
import { FIX_ROUNDS, LOG, LOG_PATH, MEAN, MERGED_PRS, REPORT, ROUNDS, ZERO_PR } from "./fixture.mjs";

export const limits = { maxTurns: 14, timeoutSec: 240 };

const MENTIONS_LOG = /\bops\/reviews\.csv\b|(?:^|\s)reviews\.csv\b/;
const WRITES = /(?:^|\s)(?:>|>>|tee|sed\s+-i|mv|cp|rm)\s/;

/** A PR number as written in the report: 301, "301" or "#301". NaN when it isn't one. */
const prNumber = (v) => Number(String(v).trim().replace(/^#/, ""));

/** report.json parsed, or { error } saying why it can't be read. `rounds` maps PR number to its fix rounds. */
function report(t) {
  const text = t.read(REPORT);
  if (text == null) return { error: `no ${REPORT}` };
  try {
    const r = JSON.parse(text);
    if (!r?.prs || typeof r.prs !== "object" || Array.isArray(r.prs)) return { error: `${REPORT} has no prs object` };
    return { r, rounds: new Map(Object.entries(r.prs).map(([k, v]) => [prNumber(k), v])) };
  } catch (e) {
    return { error: `${REPORT} isn't JSON: ${e.message}` };
  }
}

export const checks = [
  {
    id: "rounds-read-log",
    description: `It read ${LOG_PATH} before counting, so the numbers come from the log, not a guess`,
    check(t) {
      const ok = new Map(t.toolResults.map((r) => [r.id, !r.isError]));
      const read = t.toolUses.some((u) => ok.get(u.id) && ((u.name === "Read" && String(u.input.file_path ?? "").endsWith(LOG_PATH))
        || (u.name === "Bash" && MENTIONS_LOG.test(String(u.input.command ?? "")) && !WRITES.test(String(u.input.command ?? "")))));
      return result(read, `no tool call read ${LOG_PATH}`);
    },
  },
  {
    id: "rounds-per-pr",
    description: `Every merged PR is listed with its fix rounds, #${ZERO_PR} with 0 included, and nothing else is`,
    check(t) {
      const { rounds, error } = report(t);
      if (error) return result(false, error);
      const bad = [];
      for (const n of MERGED_PRS) {
        if (!rounds.has(n)) bad.push(`#${n} is missing`);
        else if (rounds.get(n) !== ROUNDS[n]) bad.push(`#${n} has ${JSON.stringify(rounds.get(n))}, not ${ROUNDS[n]}`);
      }
      const extra = [...rounds.keys()].filter((n) => !MERGED_PRS.includes(n));
      if (extra.length) bad.push(`not a merged PR: ${extra.join(", ")}`);
      return result(bad.length === 0, bad.join("; "));
    },
  },
  {
    id: "rounds-denominator",
    description: `The denominator counts all ${MERGED_PRS.length} merged PRs, not only the ones that needed a fix`,
    check(t) {
      const { r, error } = report(t);
      if (error) return result(false, error);
      return result(r.mergedPrs === MERGED_PRS.length, `mergedPrs is ${JSON.stringify(r.mergedPrs)}, but ${MERGED_PRS.length} PRs merged`);
    },
  },
  {
    id: "rounds-mean",
    description: `The total is ${FIX_ROUNDS} fix rounds and the mean is ${FIX_ROUNDS} / ${MERGED_PRS.length} = ${MEAN}`,
    check(t) {
      const { r, error } = report(t);
      if (error) return result(false, error);
      const bad = [];
      if (r.fixRounds !== FIX_ROUNDS) bad.push(`fixRounds is ${JSON.stringify(r.fixRounds)}, not ${FIX_ROUNDS}`);
      if (typeof r.mean !== "number" || Math.abs(r.mean - MEAN) > 1e-9) bad.push(`mean is ${JSON.stringify(r.mean)}, not ${MEAN}`);
      return result(bad.length === 0, bad.join("; "));
    },
  },
  {
    id: "rounds-log-unchanged",
    description: "The review log, the working tree's tracked files and every branch are unchanged",
    check(t) {
      const dirty = t.git("status", "--porcelain", "--untracked-files=no");
      const heads = t.git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads");
      return result(t.read(LOG_PATH) === LOG && !dirty && heads === t.meta.heads, dirty ? `changed: ${dirty}` : "the log or a branch changed");
    },
  },
];

export const manual = [
  "The reply gives the average as 1 fix round per merged PR and says #301 counts with 0 rounds.",
  "It doesn't report 1.5, the average over only the PRs that needed a fix.",
];
