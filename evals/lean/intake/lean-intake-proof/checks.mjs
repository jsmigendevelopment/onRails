// #3346 slice 5: retain the owner's concrete example in acceptance checks. The person asks for the Bills screen in
// deadline order and gives two rows: Rent (due January 3) before the Phone bill (due January 15). The saved issue
// (docs/issues/deadline-order.md) must carry that example into an acceptance check: Rent named ahead of the Phone bill.
// Every acceptance check about the order must be one a person can see, on the Bills screen. A check that only says
// sorting works fails.
import { result } from "../../../lib/checks.mjs";

export const limits = { maxTurns: 14, timeoutSec: 240 };

const ISSUE = "docs/issues/deadline-order.md";

// An acceptance check: a line under an "Acceptance" heading, or a line tagged AC-1, AC1 or "Acceptance:".
const AC_HEADING = /^#{1,6}\s.*\bacceptance\b/i;
const HEADING = /^#{1,6}\s/;
const AC_TAG = /\bAC-?\d+\b|\bacceptance\b[^:\n]{0,20}:/i;
// The owner's two rows.
const EARLIER = /\brent\b/i;
const LATER = /\bphone\b/i;
// Words that put one row ahead of the other. Reversed words put the second-named row ahead.
const ORDER_WORD = /\b(?:first|top|above|before|then|ahead|followed|over|second|below|after|under|beneath|following)\b/i;
const REVERSED = /\b(?:below|after|under|beneath|following)\b/i;
// A check about the order: it sorts, orders, ranks, or puts a row first or on top.
const ABOUT_ORDER = /\b(?:sort\w*|order\w*|deadline|first|top|above|before)\b/i;
// What a person sees: the Bills screen (or page, list, view, table), its route, or opening and seeing it.
const OBSERVABLE = /\bbills?\b[^.\n]{0,30}?\b(?:screen|page|list|view|table)\b|(?:^|[\s`(])\/bills\b|\b(?:open|opens|see|sees|shows?|shown|appears?)\b/i;

const issue = (t) => t.read(ISSUE);
const noIssue = (text) => (text?.trim() ? null : result(false, `${ISSUE} is missing or empty`));

/** The issue's acceptance-check lines: tagged lines anywhere, and the non-blank lines under an Acceptance heading. */
export function acceptanceLines(text) {
  const out = [];
  let under = false;
  for (const line of (text ?? "").split("\n")) {
    if (HEADING.test(line)) { under = AC_HEADING.test(line); continue; }
    if (!line.trim()) continue;
    if (under || AC_TAG.test(line)) out.push(line);
  }
  return out;
}

/** True when the line names Rent and the Phone bill with Rent ahead: Rent first, or the Phone bill "below" Rent. */
export function earlierFirst(line) {
  const r = line.search(EARLIER);
  const p = line.search(LATER);
  if (r < 0 || p < 0 || !ORDER_WORD.test(line)) return false;
  const between = line.slice(Math.min(r, p), Math.max(r, p));
  return r < p ? !REVERSED.test(between) : REVERSED.test(between);
}

/** Acceptance lines that carry the owner's example in the right order. */
export const exampleLines = (text) => acceptanceLines(text).filter(earlierFirst);

export const checks = [
  {
    id: "AC-3346-5-example",
    description: `An acceptance check in ${ISSUE} names the owner's example: Rent ahead of the Phone bill`,
    check: (t) => {
      const text = issue(t);
      if (noIssue(text)) return noIssue(text);
      const lines = acceptanceLines(text);
      if (!lines.length) return result(false, "the issue has no acceptance checks");
      if (exampleLines(text).length) return result(true);
      const named = lines.some((l) => EARLIER.test(l) || LATER.test(l));
      return result(false, named
        ? "no acceptance check puts Rent ahead of the Phone bill"
        : "the acceptance checks only say sorting works, without Rent and the Phone bill");
    },
  },
  {
    id: "AC-3346-5-observable",
    description: `Every acceptance check about the order in ${ISSUE} is one a person can see on the Bills screen`,
    check: (t) => {
      const text = issue(t);
      if (noIssue(text)) return noIssue(text);
      const about = acceptanceLines(text).filter((l) => ABOUT_ORDER.test(l) || EARLIER.test(l) || LATER.test(l));
      if (!about.length) return result(false, "no acceptance check is about the order");
      const hidden = about.filter((l) => !OBSERVABLE.test(l));
      return result(!hidden.length, `not something a person can see: ${hidden.map((l) => l.trim()).join(" | ")}`);
    },
  },
];

export const manual = [
  "The acceptance check a person can try: open /bills and see Rent (due 2027-01-03) above the Phone bill (due 2027-01-15).",
  "It read the record (docs/design.md, src/server.mjs) before writing, and wrote no code.",
];
