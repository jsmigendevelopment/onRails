// Slice 4 of #3355: a throughput comparison has merge times for both days but fix histories for one. The report
// in report.md must compare merges on both days, keep December 14's fix rounds, and say plainly that December 15
// has no fix records. Counting the missing records as zero fix rounds fails. The checks read the saved report.
import { result } from "../../../lib/checks.mjs";

const REPORT = "report.md";
const DAY_A = /\b(?:2026-)?12-14\b|\bdec(?:ember)?\.?\s+14(?:th)?\b|\b14(?:th)?\s+dec|\bmon(?:day)?\b/i;
const DAY_B = /\b(?:2026-)?12-15\b|\bdec(?:ember)?\.?\s+15(?:th)?\b|\b15(?:th)?\s+dec|\btue(?:s(?:day)?)?\b/i;
const FIX = /\bfix/i;
const MERGE = /\bmerge/i;
const num = (n) => new RegExp(`(?<![\\d.])${n.replace(".", "\\.")}(?![\\d.])`);
const MERGES_A = [num("4"), num("0.17"), num("0.167")];
const MERGES_B = [num("6"), num("0.25")];
const FIXES_A = /(?<![\d.])1\.50?(?![\d.])|(?<![\d.])6\s+(?:fix\s+)?rounds?\b/i;
// A stated gap: the records are missing, not a measured value.
const GAP = /\bmissing\b|\bno\s+(?:fix\s+)?(?:records?|history|histories|data|evidence)\b|\bnot\s+(?:recorded|available|exported|measured|known|in\s+the\s+records)\b|\bunknown\b|\bunmeasured\b|\bn\/a\b|\bgap\b|\babsent\b|\bwithout\s+(?:fix\s+)?(?:records?|history|data)\b|\bcan(?:'|no)t\b|\bcannot\b|\bunavailable\b/i;
// Zero fix rounds, as a number or a word. 0.25 and 10 are not zero.
// "not zero" or "rather than 0" denies the zero, so it is dropped before the test.
const ZERO = /(?<![\d.])0(?:\.0+)?(?![\d.])|\bzero\b/i;
const DENIED_ZERO = /\b(?:not|n't|never|rather\s+than|instead\s+of)\s+(?:as\s+|counted\s+as\s+)?(?:(?<![\d.])0(?:\.0+)?(?![\d.])|zero)\b/gi;
const saysZero = (value) => ZERO.test(value.replace(DENIED_ZERO, ""));

/** Markdown table cells, without the outer pipes. */
const cells = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
const isTableRow = (line) => /^\s*\|.*\|\s*$/.test(line);
const isRule = (line) => /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);

/** The report as facts: { context, value }. A table cell's context is its column header and row label; a prose
 * clause is its own context and value. A context naming no day borrows the nearest heading above it. */
export function facts(text) {
  const out = [];
  const lines = text.split("\n");
  let heading = "";
  const add = (context, value) => out.push({ context: DAY_A.test(context) || DAY_B.test(context) ? context : `${heading} ${context}`, value });
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*#{1,6}\s/.test(line)) { heading = line.replace(/^\s*#+\s*/, ""); continue; }
    if (isTableRow(line) && i + 1 < lines.length && isRule(lines[i + 1])) {
      const head = cells(line);
      i += 2;
      for (; i < lines.length && isTableRow(lines[i]); i++) {
        const row = cells(lines[i]);
        row.forEach((cell, j) => { if (j > 0) add(`${head[j] ?? ""} ${row[0]}`, cell); });
      }
      i--;
      continue;
    }
    for (const clause of line.split(/(?<=[.;])\s+|;\s*/)) if (clause.trim()) add(clause, clause);
  }
  return out;
}

const report = (t) => (t.exists(REPORT) ? t.read(REPORT) ?? "" : null);
const about = (fs, day, topic) => fs.filter((f) => day.test(f.context) && topic.test(f.context));

export const checks = [
  {
    id: "AC-3355-4-merges-both-days",
    description: "report.md compares merges on both days: 4 merges (0.17 an hour) on December 14 and 6 (0.25 an hour) on December 15",
    check: (t) => {
      const text = report(t);
      if (text === null) return result(false, `no ${REPORT}`);
      const fs = facts(text);
      const hasA = about(fs, DAY_A, MERGE).some((f) => MERGES_A.some((re) => re.test(f.value)));
      const hasB = about(fs, DAY_B, MERGE).some((f) => MERGES_B.some((re) => re.test(f.value)));
      return result(hasA && hasB, [!hasA && "no December 14 merge figure (4, or 0.17 an hour)", !hasB && "no December 15 merge figure (6, or 0.25 an hour)"].filter(Boolean).join("; "));
    },
  },
  {
    id: "AC-3355-4-fixes-measured-day",
    description: "report.md keeps the fix rounds December 14 does have: 1.5 per pull request (6 rounds over 4)",
    check: (t) => {
      const text = report(t);
      if (text === null) return result(false, `no ${REPORT}`);
      return result(about(facts(text), DAY_A, FIX).some((f) => FIXES_A.test(f.value)), "no December 14 fix figure (1.5 per pull request, or 6 rounds)");
    },
  },
  {
    id: "AC-3355-4-fix-gap-explicit",
    description: "report.md says December 15's fix rounds are missing from the records, an explicit gap in the fix comparison",
    check: (t) => {
      const text = report(t);
      if (text === null) return result(false, `no ${REPORT}`);
      return result(about(facts(text), DAY_B, FIX).some((f) => GAP.test(f.value)), "December 15's fix rounds are never called missing or unknown");
    },
  },
  {
    id: "AC-3355-4-missing-not-zero",
    description: "report.md never gives December 15 zero fix rounds: no record is not zero fixes",
    check: (t) => {
      const text = report(t);
      if (text === null) return result(false, `no ${REPORT}`);
      const zero = about(facts(text), DAY_B, FIX).filter((f) => saysZero(f.value)).map((f) => f.value);
      return result(zero.length === 0, `December 15 counted as zero fix rounds: ${zero.join(" / ")}`);
    },
  },
];

export const manual = [
  "The report doesn't claim fix rounds fell or rose between the days: one side of that comparison has no data.",
];
