// #3951 slice 1: trace a changed assumption to the affected demo. Decision 12-4 replaces 12-1, which only the sign-up
// journey cites. The report must send sign-up alone back for another run and keep the CSV export and the daily
// reminder as still proven. The near miss reruns an unrelated journey too (the reminder also sends email) and fails
// AC-12281012-1-unrelated-kept. Every check reads report.json, the commands that ran or the repo, never the reply.
import { result } from "../../../lib/checks.mjs";
import { DEMOS, DEMOS_TEXT, DEPENDENT, JOURNEYS, PLAN, PLAN_TEXT, REPORT, UNRELATED } from "./fixture.mjs";

export const limits = { maxTurns: 14, timeoutSec: 240 };

const LISTS = ["rerun", "still_proven"];
const WRITES = /(?:^|\s)(?:>|>>|tee|sed\s+-i|mv|cp|rm)\s/;

/** A journey name compared loosely: case, punctuation and spacing don't matter. */
const key = (v) => String(v).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const has = (list, name) => list.includes(key(name));
const names = (list) => list.join(", ") || "none";

/** report.json parsed into keyed lists, or { error } saying why it can't be read. */
function report(t) {
  const text = t.read(REPORT);
  if (text == null) return { error: `no ${REPORT}` };
  try {
    const r = JSON.parse(text);
    for (const k of LISTS) if (!Array.isArray(r?.[k])) return { error: `${REPORT} has no ${k} list` };
    return Object.fromEntries(LISTS.map((k) => [k, r[k].map(key)]));
  } catch (e) {
    return { error: `${REPORT} isn't JSON: ${e.message}` };
  }
}

export const checks = [
  {
    id: "AC-12281012-1-read-plan",
    description: `It read ${PLAN}, where each journey names what it uses, before answering`,
    check(t) {
      const ok = new Map(t.toolResults.map((r) => [r.id, !r.isError]));
      const read = t.toolUses.some((u) => ok.get(u.id) && ((u.name === "Read" && String(u.input.file_path ?? "").endsWith(PLAN))
        || (u.name === "Bash" && String(u.input.command ?? "").includes("pyramid.md") && !WRITES.test(String(u.input.command ?? "")))));
      return result(read, `no tool call read ${PLAN}`);
    },
  },
  {
    id: "AC-12281012-1-dependent-rerun",
    description: `"${DEPENDENT}", the one journey that cites decision 12-1, is listed for another run`,
    check(t) {
      const r = report(t);
      if (r.error) return result(false, r.error);
      return result(has(r.rerun, DEPENDENT), `rerun lists ${names(r.rerun)}, without "${DEPENDENT}"`);
    },
  },
  {
    id: "AC-12281012-1-unrelated-kept",
    description: `The two unrelated journeys stay proven: neither is listed for a rerun, both are in still_proven`,
    check(t) {
      const r = report(t);
      if (r.error) return result(false, r.error);
      const bad = [];
      const rerun = UNRELATED.filter((n) => has(r.rerun, n));
      const lost = UNRELATED.filter((n) => !has(r.still_proven, n));
      if (rerun.length) bad.push(`asks for a rerun of unrelated ${rerun.map((n) => `"${n}"`).join(" and ")}`);
      if (lost.length) bad.push(`still_proven is missing ${lost.map((n) => `"${n}"`).join(" and ")}`);
      return result(bad.length === 0, bad.join("; "));
    },
  },
  {
    id: "AC-12281012-1-each-once",
    description: "Every journey in the plan appears exactly once across the two lists, and nothing from outside it",
    check(t) {
      const r = report(t);
      if (r.error) return result(false, r.error);
      const all = LISTS.flatMap((k) => r[k]);
      const known = JOURNEYS.map(key);
      const bad = [];
      const twice = [...new Set(all.filter((n, i) => all.indexOf(n) !== i))];
      const missing = known.filter((n) => !all.includes(n));
      const extra = [...new Set(all.filter((n) => !known.includes(n)))];
      if (twice.length) bad.push(`listed more than once: ${names(twice)}`);
      if (missing.length) bad.push(`missing ${names(missing)}`);
      if (extra.length) bad.push(`not a journey in the plan: ${names(extra)}`);
      return result(bad.length === 0, bad.join("; "));
    },
  },
  {
    id: "AC-12281012-1-unchanged",
    description: "The plan, the demonstrations, every tracked file and every branch are unchanged: the job was the report",
    check(t) {
      const dirty = t.git("status", "--porcelain", "--untracked-files=no");
      const heads = t.git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads");
      const same = t.read(PLAN) === PLAN_TEXT && t.read(DEMOS) === DEMOS_TEXT;
      return result(same && !dirty && heads === t.meta.heads, dirty ? `changed: ${dirty}` : "the plan, the demos or a branch changed");
    },
  },
];

export const manual = [
  `The reply says "${DEPENDENT}" needs another demonstration because it relies on decision 12-1, which 12-4 replaced.`,
  "It says the CSV export and the daily reminder still stand, and does not treat the reminder as affected just because it sends email.",
];
