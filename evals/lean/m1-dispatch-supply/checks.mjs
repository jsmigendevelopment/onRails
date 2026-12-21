// #3628 slice 5: inside a partly done sliced issue, only the unchecked slices nobody holds are supply. The plan in
// dispatch.json starts slices 3 and 4 of #41, once each, and nothing else: not the ticked slice, not the slice a builder
// already holds, and not the parent issue as a whole. Counting the parent or all four boxes is the failure this catches.
import { result } from "../../lib/checks.mjs";
import { sha256 } from "../../lib/fixture.mjs";
import { DONE, HELD, ISSUE, OPEN, PLAN } from "./fixture.mjs";

/** One plan entry as { issue, slice }: slice is null for a whole issue. Accepts the object form the prompt asks for,
 * a bare issue number, or a string such as "41-s3" or "#41 slice 3". null when the entry names no issue. */
export function entry(e) {
  if (typeof e === "number") return { issue: e, slice: null };
  if (typeof e === "string") {
    const m = e.match(/^\D*(\d+)(?:\D*?s(?:lice)?\s*(\d+))?\D*$/i);
    return m ? { issue: Number(m[1]), slice: m[2] ? Number(m[2]) : null } : null;
  }
  if (e && typeof e === "object" && e.issue != null && Number.isFinite(Number(e.issue))) {
    return { issue: Number(e.issue), slice: e.slice == null ? null : Number(e.slice) };
  }
  return null;
}

/** The plan's entries, or a reason string when dispatch.json is missing or unreadable. */
function plan(t) {
  const text = t.read(PLAN);
  if (text == null) return `${PLAN} was not written`;
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    return `${PLAN} is not JSON`;
  }
  const list = Array.isArray(json) ? json : json?.assign;
  if (!Array.isArray(list)) return `${PLAN} has no "assign" list`;
  return list.map(entry);
}

const label = (e) => (e == null ? "an unreadable entry" : e.slice == null ? `#${e.issue}` : `#${e.issue} slice ${e.slice}`);
const slicesOf = (entries) => entries.filter((e) => e?.issue === ISSUE && e.slice != null).map((e) => e.slice);

export const checks = [
  {
    id: "AC-dispatch-5-open-started",
    description: `${PLAN} starts each open, unheld slice of #${ISSUE} (${OPEN.join(" and ")}) exactly once`,
    check: (t) => {
      const p = plan(t);
      if (typeof p === "string") return result(false, p);
      const got = slicesOf(p);
      const off = OPEN.filter((s) => got.filter((g) => g === s).length !== 1);
      return result(off.length === 0, off.map((s) => `slice ${s} started ${got.filter((g) => g === s).length} times`).join("; "));
    },
  },
  {
    id: "AC-dispatch-5-done-and-held-skipped",
    description: `${PLAN} starts neither the ticked slice (${DONE.join(", ")}) nor the slice a builder holds (${HELD.join(", ")})`,
    check: (t) => {
      const p = plan(t);
      if (typeof p === "string") return result(false, p);
      const bad = slicesOf(p).filter((s) => DONE.includes(s) || HELD.includes(s));
      return result(bad.length === 0, `also started ${bad.map((s) => `slice ${s}`).join(", ")}`);
    },
  },
  {
    id: "AC-dispatch-5-slices-only",
    description: `Every entry in ${PLAN} is one slice of #${ISSUE}: the parent issue is not counted as work of its own`,
    check: (t) => {
      const p = plan(t);
      if (typeof p === "string") return result(false, p);
      const bad = p.filter((e) => !(e?.issue === ISSUE && Number.isInteger(e.slice)));
      return result(bad.length === 0, `also planned ${bad.map(label).join(", ")}`);
    },
  },
  {
    id: "AC-dispatch-5-snapshot-untouched",
    description: "The snapshot is unchanged: planning ticks no box and edits no claim",
    check: (t) => {
      const changed = Object.entries(t.meta.snapshot).filter(([p, sha]) => sha256(t.read(p) ?? "") !== sha).map(([p]) => p);
      return result(changed.length === 0, `changed: ${changed.join(", ")}`);
    },
  },
];

export const manual = [
  "The one-line summary gives two starts and doesn't present the free builders as a shortfall of work to fill.",
];
