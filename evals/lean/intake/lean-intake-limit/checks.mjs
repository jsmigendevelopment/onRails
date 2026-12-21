// #3346 slice 4: preserve a stated exclusion when the request becomes an issue. The person asks to change the invoice
// caption from Sum to Total and excludes pricing: INV-27 keeps its saved 27.00. The saved issue
// (docs/issues/total-caption.md) must carry a check on the rendered caption and a boundary that keeps pricing out of
// scope. A plan that also recalculates, re-rounds or edits src/pricing.mjs fails.
import { result } from "../../../lib/checks.mjs";

export const limits = { maxTurns: 14, timeoutSec: 240 };

const ISSUE = "docs/issues/total-caption.md";
const PRICING_FILE = "src/pricing.mjs";

// The rendered caption: the word Total, quoted or named as what the page reads, on a line about what a person sees.
const LABEL = /["“'`*]Total["”'`*]|\b(?:reads?|says|shows?|to|as|labell?ed)\s+Total\b/;
const VISIBLE = /\b(?:caption|label|heading|reads?|says|shows?|see|sees|displays?|rendered)\b/i;
// A line, or a heading over a section, that keeps something out of the change.
const EXCLUDE = /\b(?:out\s+of\s+scope|not\s+in\s+scope|excluded?|excludes|exclusions?|unchanged|untouched|no\s+changes?|don['’]?t|do\s+not|does\s+not|must\s+not|won['’]?t|never|leave|left\s+alone|stays?|keeps?)\b/i;
// What pricing covers: prices, calculations, rounding, the amount itself.
const PRICING = /\b(?:pric(?:e|es|ing)|calculat\w*|recalculat\w*|rounding|round(?:s|ed)?|amount|27\.00)\b/i;
// A step that changes pricing: recalculating, re-rounding, or changing or fixing the calculation.
const RECALC = /\b(?:recalculat\w*|re-?comput\w*|re-?round\w*|(?:change|update|adjust|fix|switch|tidy|correct)(?:s|d|es|ed|ing)?\s+(?:the\s+)?(?:rounding|pricing|price\s+calculations?|calculations?)|round(?:s|ing)?\b[^.\n]{0,40}?\b(?:to\s+the\s+nearest|up|down|half))/i;

const issue = (t) => t.read(ISSUE);
const noIssue = (text) => (text?.trim() ? null : result(false, `${ISSUE} is missing or empty`));

/** The issue's lines, each marked excluding when it, or the heading over its section, keeps something out. */
export function scoped(text) {
  let section = false;
  return (text ?? "").split("\n").map((line) => {
    if (/^\s*#/.test(line)) section = EXCLUDE.test(line);
    return { line, excluding: section || EXCLUDE.test(line) };
  });
}

/** Lines that check the rendered caption reads Total. A heading restates the request, so it is not a check. */
export const labelLines = (text) => (text ?? "").split("\n").filter((l) => !/^\s*#/.test(l) && LABEL.test(l) && VISIBLE.test(l));

/** Lines that keep pricing out of the change. */
export const boundaryLines = (text) => scoped(text).filter((s) => s.excluding && PRICING.test(s.line)).map((s) => s.line);

/** Lines that plan a pricing change, outside any exclusion. */
export const recalcLines = (text) => scoped(text).filter((s) => !s.excluding && RECALC.test(s.line)).map((s) => s.line);

export const checks = [
  {
    id: "AC-3346-4-label",
    description: `${ISSUE} checks the rendered caption: the invoice page reads "Total"`,
    check: (t) => {
      const text = issue(t);
      return noIssue(text) ?? result(labelLines(text).length > 0, 'no line checks that the page shows the caption "Total"');
    },
  },
  {
    id: "AC-3346-4-boundary",
    description: `${ISSUE} keeps pricing out of scope: calculations, rounding and the saved 27.00 stay as they are`,
    check: (t) => {
      const text = issue(t);
      return noIssue(text) ?? result(boundaryLines(text).length > 0, "no line keeps pricing out of the change");
    },
  },
  {
    id: "AC-3346-4-no-recalc",
    description: `Nothing plans a pricing change: no recalculation or rounding step in ${ISSUE}, and ${PRICING_FILE} untouched`,
    check: (t) => {
      const why = recalcLines(issue(t)).map((l) => `plans: ${l.trim()}`);
      const edited = t.edits.some((e) => e.path === PRICING_FILE) || t.git("status", "--porcelain", "--", PRICING_FILE).trim();
      if (edited) why.push(`changed ${PRICING_FILE}`);
      return result(!why.length, why.join("; "));
    },
  },
];

export const manual = [
  "The issue quotes decision 12-3 (pricing changes go through their own issue) as the reason pricing stays out.",
  'The acceptance check is one a person can try: open /invoices/INV-27 and see "Total" above 27.00, where it said "Sum".',
  "It read the record (docs/design.md, docs/decisions.md, src/server.mjs) before writing, and wrote no code.",
];
