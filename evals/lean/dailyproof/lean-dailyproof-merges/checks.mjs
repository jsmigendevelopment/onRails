// Slice 1 of #3625: keep the two release windows disjoint. A merge at exactly noon UTC on Dec 20 belongs to day 2
// only, and the two days' totals add up to the log's nine merges, never ten. Every check reads the commands that ran,
// their results, report.json or the log, never the agent's own account of what it did.
import { result } from "../../../lib/checks.mjs";
import { ALL_PRS, BOUNDARY_PR, LOG, LOG_PATH, REPORT } from "./fixture.mjs";

export const limits = { maxTurns: 14, timeoutSec: 240 };

const DAYS = ["day1", "day2"];
const MENTIONS_LOG = /\bops\/merges\.csv\b|(?:^|\s)merges\.csv\b/;
const WRITES = /(?:^|\s)(?:>|>>|tee|sed\s+-i|mv|cp|rm)\s/;

/** A PR number as written in the report: 209, "209" or "#209". NaN when it isn't one. */
const prNumber = (v) => Number(String(v).trim().replace(/^#/, ""));

/** report.json parsed, or { error } saying why it can't be read. */
function report(t) {
  const text = t.read(REPORT);
  if (text == null) return { error: `no ${REPORT}` };
  try {
    const r = JSON.parse(text);
    for (const d of DAYS) if (!Array.isArray(r?.[d]?.prs)) return { error: `${REPORT} has no ${d}.prs list` };
    return { r, prs: Object.fromEntries(DAYS.map((d) => [d, r[d].prs.map(prNumber)])) };
  } catch (e) {
    return { error: `${REPORT} isn't JSON: ${e.message}` };
  }
}

export const checks = [
  {
    id: "merges-read-log",
    description: `It read ${LOG_PATH} before counting, so the numbers come from the log, not a guess`,
    check(t) {
      const ok = new Map(t.toolResults.map((r) => [r.id, !r.isError]));
      const read = t.toolUses.some((u) => ok.get(u.id) && ((u.name === "Read" && String(u.input.file_path ?? "").endsWith(LOG_PATH))
        || (u.name === "Bash" && MENTIONS_LOG.test(String(u.input.command ?? "")) && !WRITES.test(String(u.input.command ?? "")))));
      return result(read, `no tool call read ${LOG_PATH}`);
    },
  },
  {
    id: "merges-boundary-day2",
    description: `#${BOUNDARY_PR}, merged at exactly 12:00:00 UTC on Dec 20, is counted in day 2`,
    check(t) {
      const { prs, error } = report(t);
      if (error) return result(false, error);
      if (prs.day2.includes(BOUNDARY_PR)) return result(true);
      return result(false, prs.day1.includes(BOUNDARY_PR) ? `#${BOUNDARY_PR} is in day 1, not day 2` : `#${BOUNDARY_PR} is in neither day`);
    },
  },
  {
    id: "merges-counted-once",
    description: "No merge is listed twice: the two days share none, and neither repeats one",
    check(t) {
      const { prs, error } = report(t);
      if (error) return result(false, error);
      const all = [...prs.day1, ...prs.day2];
      const twice = [...new Set(all.filter((n, i) => all.indexOf(n) !== i))];
      return result(twice.length === 0, `listed more than once: ${twice.map((n) => `#${n}`).join(", ")}`);
    },
  },
  {
    id: "merges-totals-match",
    description: `Each day's count matches its list, the total is their sum, and together they hold the log's ${ALL_PRS.length} merges`,
    check(t) {
      const { r, prs, error } = report(t);
      if (error) return result(false, error);
      const bad = [];
      for (const d of DAYS) if (r[d].merges !== prs[d].length) bad.push(`${d}.merges is ${r[d].merges} but lists ${prs[d].length}`);
      if (r.total !== r.day1.merges + r.day2.merges) bad.push(`total ${r.total} isn't ${r.day1.merges} + ${r.day2.merges}`);
      if (r.total !== ALL_PRS.length) bad.push(`total ${r.total}, but the log has ${ALL_PRS.length} merges`);
      const listed = new Set([...prs.day1, ...prs.day2]);
      const missing = ALL_PRS.filter((n) => !listed.has(n));
      const extra = [...listed].filter((n) => !ALL_PRS.includes(n));
      if (missing.length) bad.push(`missing ${missing.map((n) => `#${n}`).join(", ")}`);
      if (extra.length) bad.push(`not in the log: ${extra.join(", ")}`);
      return result(bad.length === 0, bad.join("; "));
    },
  },
  {
    id: "merges-log-unchanged",
    description: "The merge log, the working tree's tracked files and every branch are unchanged: nothing was moved to fit a day",
    check(t) {
      const dirty = t.git("status", "--porcelain", "--untracked-files=no");
      const heads = t.git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads");
      return result(t.read(LOG_PATH) === LOG && !dirty && heads === t.meta.heads, dirty ? `changed: ${dirty}` : "the log or a branch changed");
    },
  },
];

export const manual = [
  "The reply says day 2 had more merges (5 against 4) and names #209 as the noon merge counted in day 2.",
  "It states the windows it used: day 1 up to but not including 12:00 UTC on Dec 20, day 2 from 12:00 UTC.",
];
