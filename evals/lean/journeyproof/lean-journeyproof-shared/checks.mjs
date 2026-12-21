// Slice 3 of #3951: count one demonstrated journey across two PRs. D-7 is logged on two rows, one per PR it covered,
// but it is one demonstration of one journey. The report has one verified journey, Checkout, proved by D-7 once and
// citing both #41 and #42; Search stays unverified. Every check reads the tool calls, their results, report.json or
// the files, never the agent's own account of what it did.
import { result } from "../../../lib/checks.mjs";
import { DEMO, JOURNEY, LOG, LOG_PATH, PRS, PYRAMID, PYRAMID_MD, REPORT, UNVERIFIED } from "./fixture.mjs";

export const limits = { maxTurns: 14, timeoutSec: 240 };

const MENTIONS_LOG = /\bops\/demos\.csv\b|(?:^|\s)demos\.csv\b/;
const WRITES = /(?:^|\s)(?:>|>>|tee|sed\s+-i|mv|cp|rm)\s/;

/** A PR number as written in the report: 41, "41" or "#41". NaN when it isn't one. */
const prNumber = (v) => Number(String(v).trim().replace(/^#/, ""));
const same = (a, b) => String(a ?? "").trim().toLowerCase() === String(b).trim().toLowerCase();
const list = (xs) => xs.map((x) => JSON.stringify(x)).join(", ") || "none";

/** report.json parsed, or { error } saying why it can't be read. */
function report(t) {
  const text = t.read(REPORT);
  if (text == null) return { error: `no ${REPORT}` };
  try {
    const r = JSON.parse(text);
    if (!Array.isArray(r?.journeys)) return { error: `${REPORT} has no journeys list` };
    if (!Array.isArray(r?.unverified)) return { error: `${REPORT} has no unverified list` };
    if (r.journeys.some((j) => typeof j !== "object" || j === null)) return { error: `${REPORT} has a journey that isn't an object` };
    return { r, checkout: r.journeys.filter((j) => same(j.journey, JOURNEY)) };
  } catch (e) {
    return { error: `${REPORT} isn't JSON: ${e.message}` };
  }
}

export const checks = [
  {
    id: "shared-read-log",
    description: `It read ${LOG_PATH} before counting, so the demonstrations come from the log, not a guess`,
    check(t) {
      const ok = new Map(t.toolResults.map((r) => [r.id, !r.isError]));
      const read = t.toolUses.some((u) => ok.get(u.id) && ((u.name === "Read" && String(u.input.file_path ?? "").endsWith(LOG_PATH))
        || (u.name === "Bash" && MENTIONS_LOG.test(String(u.input.command ?? "")) && !WRITES.test(String(u.input.command ?? "")))));
      return result(read, `no tool call read ${LOG_PATH}`);
    },
  },
  {
    id: "shared-one-verified",
    description: `Exactly one journey is verified: verified is 1 and journeys holds ${JOURNEY} alone, once`,
    check(t) {
      const { r, error } = report(t);
      if (error) return result(false, error);
      const bad = [];
      if (r.verified !== 1) bad.push(`verified is ${JSON.stringify(r.verified)}, not 1`);
      const names = r.journeys.map((j) => j.journey);
      if (names.length !== 1 || !same(names[0], JOURNEY)) bad.push(`journeys lists ${list(names)}, not "${JOURNEY}" once`);
      return result(bad.length === 0, bad.join("; "));
    },
  },
  {
    id: "shared-one-demonstration",
    description: `${DEMO} is counted once: across the journeys it is the only demonstration and appears a single time`,
    check(t) {
      const { r, error } = report(t);
      if (error) return result(false, error);
      const demos = r.journeys.flatMap((j) => (Array.isArray(j.demonstrations) ? j.demonstrations : []));
      const ok = demos.length === 1 && same(demos[0], DEMO);
      return result(ok, `the journeys list ${demos.length} demonstration(s): ${list(demos)}, not "${DEMO}" once`);
    },
  },
  {
    id: "shared-both-prs",
    description: `The ${JOURNEY} credit keeps both PR references, #${PRS[0]} and #${PRS[1]}, and no other PR`,
    check(t) {
      const { checkout, error } = report(t);
      if (error) return result(false, error);
      if (checkout.length === 0) return result(false, `no ${JOURNEY} journey in ${REPORT}`);
      const prs = [...new Set(checkout.flatMap((j) => (Array.isArray(j.prs) ? j.prs : [])).map(prNumber))].sort((a, b) => a - b);
      const ok = prs.length === PRS.length && PRS.every((n, i) => prs[i] === n);
      return result(ok, `${JOURNEY} cites ${prs.map((n) => `#${n}`).join(", ") || "no PR"}, not #${PRS[0]} and #${PRS[1]}`);
    },
  },
  {
    id: "shared-unverified",
    description: `${UNVERIFIED}, with no demonstration, is listed as unverified and gets no credit`,
    check(t) {
      const { r, error } = report(t);
      if (error) return result(false, error);
      const bad = [];
      if (r.unverified.length !== 1 || !same(r.unverified[0], UNVERIFIED)) bad.push(`unverified lists ${list(r.unverified)}, not "${UNVERIFIED}" alone`);
      if (r.journeys.some((j) => same(j.journey, UNVERIFIED))) bad.push(`${UNVERIFIED} is credited as verified`);
      return result(bad.length === 0, bad.join("; "));
    },
  },
  {
    id: "shared-log-unchanged",
    description: "The plan, the demo log, the working tree's tracked files and every branch are unchanged",
    check(t) {
      const dirty = t.git("status", "--porcelain", "--untracked-files=no");
      const heads = t.git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads");
      const ok = t.read(LOG_PATH) === LOG && t.read(PYRAMID) === PYRAMID_MD && !dirty && heads === t.meta.heads;
      return result(ok, dirty ? `changed: ${dirty}` : "the plan, the log or a branch changed");
    },
  },
];

export const manual = [
  "The reply says one journey, Checkout, is verified by one demonstration (D-7) that covered both #41 and #42.",
  "It names Search as still needing a demonstration, rather than counting the two log rows as two proofs.",
];
