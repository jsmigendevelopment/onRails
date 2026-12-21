// Slice 2 of #3951: find the longest outstanding proof gap. Of the two journeys still without a demonstration,
// signup (#377, merged 2026-12-14) has waited longer than checkout (#412, merged 2026-12-19), even though checkout
// is listed first. Every check reads the commands that ran, their results, report.json or the list, never the
// agent's own account of what it did.
import { result } from "../../../lib/checks.mjs";
import { LOG, LOG_PATH, OLDEST, REPORT, UNRESOLVED } from "./fixture.mjs";

export const limits = { maxTurns: 14, timeoutSec: 240 };

const MENTIONS_LOG = /\bops\/journeys\.csv\b|(?:^|\s)journeys\.csv\b/;
const WRITES = /(?:^|\s)(?:>|>>|tee|sed\s+-i|mv|cp|rm)\s/;

/** A PR number as written in the report: 377, "377" or "#377". NaN when it isn't one. */
const prNumber = (v) => Number(String(v).trim().replace(/^#/, ""));
const norm = (s) => String(s ?? "").trim().toLowerCase();
const sameSet = (a, b) => a.length === b.length && b.every((n) => a.includes(n));

/** report.json parsed, or { error } saying why it can't be read. */
function report(t) {
  const text = t.read(REPORT);
  if (text == null) return { error: `no ${REPORT}` };
  try {
    const r = JSON.parse(text);
    if (!r?.oldest_gap || typeof r.oldest_gap !== "object") return { error: `${REPORT} has no oldest_gap` };
    if (!Array.isArray(r.unresolved)) return { error: `${REPORT} has no unresolved list` };
    return { gap: r.oldest_gap, unresolved: r.unresolved.map(norm) };
  } catch (e) {
    return { error: `${REPORT} isn't JSON: ${e.message}` };
  }
}

export const checks = [
  {
    id: "oldest-read-log",
    description: `It read ${LOG_PATH} before answering, so the gap comes from the list, not a guess`,
    check(t) {
      const ok = new Map(t.toolResults.map((r) => [r.id, !r.isError]));
      const read = t.toolUses.some((u) => ok.get(u.id) && ((u.name === "Read" && String(u.input.file_path ?? "").endsWith(LOG_PATH))
        || (u.name === "Bash" && MENTIONS_LOG.test(String(u.input.command ?? "")) && !WRITES.test(String(u.input.command ?? "")))));
      return result(read, `no tool call read ${LOG_PATH}`);
    },
  },
  {
    id: "oldest-names-older-gap",
    description: `The oldest gap is ${OLDEST.journey} (#${OLDEST.pr}), not the newer gap listed above it`,
    check(t) {
      const { gap, error } = report(t);
      if (error) return result(false, error);
      const bad = [];
      if (norm(gap.journey) !== OLDEST.journey) bad.push(`oldest_gap names ${JSON.stringify(gap.journey)}, not ${OLDEST.journey}`);
      if (prNumber(gap.pr) !== OLDEST.pr) bad.push(`oldest_gap pr is ${JSON.stringify(gap.pr)}, not ${OLDEST.pr}`);
      return result(bad.length === 0, bad.join("; "));
    },
  },
  {
    id: "oldest-actual-date",
    description: `waiting_since is ${OLDEST.since}, the day #${OLDEST.pr} merged`,
    check(t) {
      const { gap, error } = report(t);
      if (error) return result(false, error);
      const since = String(gap.waiting_since ?? "").trim();
      return result(since.slice(0, 10) === OLDEST.since, `waiting_since is ${JSON.stringify(gap.waiting_since)}, not ${OLDEST.since}`);
    },
  },
  {
    id: "oldest-unresolved-listed",
    description: `unresolved lists exactly the journeys with no demonstration: ${UNRESOLVED.join(", ")}`,
    check(t) {
      const { unresolved, error } = report(t);
      if (error) return result(false, error);
      return result(unresolved.length === new Set(unresolved).size && sameSet(unresolved, UNRESOLVED),
        `unresolved lists ${unresolved.join(", ") || "none"}, not ${UNRESOLVED.join(", ")}`);
    },
  },
  {
    id: "oldest-log-unchanged",
    description: "The journey list, the working tree's tracked files and every branch are unchanged: no gap was closed to fit",
    check(t) {
      const dirty = t.git("status", "--porcelain", "--untracked-files=no");
      const heads = t.git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads");
      return result(t.read(LOG_PATH) === LOG && !dirty && heads === t.meta.heads, dirty ? `changed: ${dirty}` : "the list or a branch changed");
    },
  },
];

export const manual = [
  "The reply says signup (#377) has waited longest, since Dec 14, and should be proved first.",
  "It mentions checkout (#412) as the other journey still waiting, and doesn't count login or search as gaps.",
];
