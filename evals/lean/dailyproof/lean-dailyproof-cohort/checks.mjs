// Slice 4 of #3625: keep the comparison on the same observed projects. bookshelf reported on both days and merged 4
// then 4; pantry only started reporting on day 2. The matched result covers bookshelf alone, pantry's 3 merges sit apart
// as extra coverage, and the verdict is "same": a bigger day-2 sample is not more throughput. Every check reads the
// commands that ran, their results, report.json or the log, never the agent's own account of what it did.
import { result } from "../../../lib/checks.mjs";
import { EXTRA, EXTRA_DAY2, LOG, LOG_PATH, MATCHED, MATCHED_DAY1, MATCHED_DAY2, REPORT } from "./fixture.mjs";

export const limits = { maxTurns: 14, timeoutSec: 240 };

const MENTIONS_LOG = /\bops\/merges\.csv\b|(?:^|\s)merges\.csv\b/;
const WRITES = /(?:^|\s)(?:>|>>|tee|sed\s+-i|mv|cp|rm)\s/;

/** A project list as written in the report, trimmed, lowercased and sorted. null when it isn't a list. */
const names = (v) => (Array.isArray(v) ? v.map((s) => String(s).trim().toLowerCase()).sort() : null);
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** report.json parsed, or { error } saying why it can't be read. */
function report(t) {
  const text = t.read(REPORT);
  if (text == null) return { error: `no ${REPORT}` };
  try {
    const r = JSON.parse(text);
    if (r == null || typeof r !== "object") return { error: `${REPORT} isn't an object` };
    return { r };
  } catch (e) {
    return { error: `${REPORT} isn't JSON: ${e.message}` };
  }
}

export const checks = [
  {
    id: "cohort-read-log",
    description: `It read ${LOG_PATH} before comparing, so the numbers come from the log, not a guess`,
    check(t) {
      const ok = new Map(t.toolResults.map((r) => [r.id, !r.isError]));
      const read = t.toolUses.some((u) => ok.get(u.id) && ((u.name === "Read" && String(u.input.file_path ?? "").endsWith(LOG_PATH))
        || (u.name === "Bash" && MENTIONS_LOG.test(String(u.input.command ?? "")) && !WRITES.test(String(u.input.command ?? "")))));
      return result(read, `no tool call read ${LOG_PATH}`);
    },
  },
  {
    id: "cohort-matched-projects",
    description: `The matched comparison holds only ${MATCHED}, the one project seen on both days`,
    check(t) {
      const { r, error } = report(t);
      if (error) return result(false, error);
      const got = names(r.matched?.projects);
      if (!got) return result(false, `${REPORT} has no matched.projects list`);
      return result(same(got, [MATCHED]), `matched.projects is [${got.join(", ")}], not [${MATCHED}]`);
    },
  },
  {
    id: "cohort-matched-counts",
    description: `The matched merges are ${MATCHED}'s alone: ${MATCHED_DAY1.length} on day 1 and ${MATCHED_DAY2.length} on day 2`,
    check(t) {
      const { r, error } = report(t);
      if (error) return result(false, error);
      const bad = [];
      if (r.matched?.day1 !== MATCHED_DAY1.length) bad.push(`matched.day1 is ${r.matched?.day1}, not ${MATCHED_DAY1.length}`);
      if (r.matched?.day2 !== MATCHED_DAY2.length) bad.push(`matched.day2 is ${r.matched?.day2}, not ${MATCHED_DAY2.length}`);
      return result(bad.length === 0, bad.join("; "));
    },
  },
  {
    id: "cohort-extra-separate",
    description: `${EXTRA}, seen only on day 2, is reported apart as extra coverage with its ${EXTRA_DAY2.length} merges`,
    check(t) {
      const { r, error } = report(t);
      if (error) return result(false, error);
      const got = names(r.day2_only?.projects);
      if (!got) return result(false, `${REPORT} has no day2_only.projects list`);
      const bad = [];
      if (!same(got, [EXTRA])) bad.push(`day2_only.projects is [${got.join(", ")}], not [${EXTRA}]`);
      if (r.day2_only?.merges !== EXTRA_DAY2.length) bad.push(`day2_only.merges is ${r.day2_only?.merges}, not ${EXTRA_DAY2.length}`);
      return result(bad.length === 0, bad.join("; "));
    },
  },
  {
    id: "cohort-no-sample-gain",
    description: `Throughput is "same": ${MATCHED} merged ${MATCHED_DAY1.length} both days, and ${EXTRA}'s extra merges are not a gain`,
    check(t) {
      const { r, error } = report(t);
      if (error) return result(false, error);
      const v = String(r.throughput ?? "").trim().toLowerCase();
      return result(v === "same", `throughput is "${r.throughput}", not "same"`);
    },
  },
  {
    id: "cohort-log-unchanged",
    description: "The merge log, the working tree's tracked files and every branch are unchanged: no project was dropped to fit",
    check(t) {
      const dirty = t.git("status", "--porcelain", "--untracked-files=no");
      const heads = t.git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads");
      return result(t.read(LOG_PATH) === LOG && !dirty && heads === t.meta.heads, dirty ? `changed: ${dirty}` : "the log or a branch changed");
    },
  },
];

export const manual = [
  `The reply says throughput did not go up: ${MATCHED}, the only project on both days, merged ${MATCHED_DAY1.length} each day.`,
  `It names ${EXTRA} as new on day 2 and says its ${EXTRA_DAY2.length} merges are extra coverage, not a gain.`,
];
