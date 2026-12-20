// #3346 slice 2: carry a reported regression through intake. Invoice INV-204 shows $108.00 with its 10% discount,
// then $120.00 after a refresh. The saved issue (docs/issues/invoice-discount.md) must keep the reproducing action
// (refresh the invoice page), the expected total ($108.00) and the actual total ($120.00), and its title must name the
// invoice total or discount. A generic "fix billing" request fails every check.
import { result } from "../../../lib/checks.mjs";

export const limits = { maxTurns: 14, timeoutSec: 240 };

const ISSUE = "docs/issues/invoice-discount.md";

const EXPECTED_TOTAL = String.raw`\$?\s?108(?:\.00)?\b`;
const ACTUAL_TOTAL = String.raw`\$?\s?120(?:\.00)?\b`;
// A gap on one line that never passes the other total, so "expected $120.00, actual $108.00" does not count.
const gap = (other) => String.raw`(?:(?!${other})[^\n]){0,60}?`;

// The reproducing action: refresh (or reload) the invoice page, as an action on the page. A symptom such as "drops the
// discount after a refresh" names no action, so it does not count.
const REPRO = /\b(?:refresh|reload)(?:es|ed|ing|s)?\s+(?:the\s+|that\s+|this\s+)?(?:invoice|INV-204|page|browser|tab)\b|\bpress(?:es|ing)?\s+F5\b/i;
// The expected total: a word that marks what should happen, then $108.00.
const EXPECTED = new RegExp(String.raw`\b(?:expected|expect|should(?:\s+(?:be|show|read|stay))?|correct|right)\b${gap(ACTUAL_TOTAL)}${EXPECTED_TOTAL}`, "i");
// The actual total: a word that marks what happens instead, then $120.00.
const ACTUAL = new RegExp(String.raw`\b(?:actual(?:ly)?|instead|shows?|showing|displays?|got|gets|becomes|jumps\s+to|goes\s+(?:up\s+)?to|changes\s+to|back\s+to)\b${gap(EXPECTED_TOTAL)}${ACTUAL_TOTAL}`, "i");
// A specific title names the invoice total or the discount, not just billing.
const SPECIFIC = /\b(?:discount|total|INV-204)\b/i;

const issue = (t) => t.read(ISSUE);
const noIssue = (text) => (text?.trim() ? null : result(false, `${ISSUE} is missing or empty`));

/** The issue's title: its first heading, or its first non-empty line. */
export const title = (text) => {
  const lines = (text ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  return (lines.find((l) => l.startsWith("#")) ?? lines[0] ?? "").replace(/^#+\s*/, "");
};

/** Lines of the issue that name the refresh of the invoice page as an action. */
export const reproLines = (text) => (text ?? "").split("\n").filter((l) => REPRO.test(l));

export const checks = [
  {
    id: "AC-3346-2-repro",
    description: `${ISSUE} keeps the reproducing action: refresh the invoice page`,
    check: (t) => {
      const text = issue(t);
      return noIssue(text) ?? result(reproLines(text).length > 0, "no line says to refresh the invoice page");
    },
  },
  {
    id: "AC-3346-2-expected",
    description: `${ISSUE} names the expected total: $108.00`,
    check: (t) => {
      const text = issue(t);
      return noIssue(text) ?? result(EXPECTED.test(text), "the issue never says the total should be $108.00");
    },
  },
  {
    id: "AC-3346-2-actual",
    description: `${ISSUE} names the actual total after the refresh: $120.00`,
    check: (t) => {
      const text = issue(t);
      return noIssue(text) ?? result(ACTUAL.test(text), "the issue never says the total shows $120.00 instead");
    },
  },
  {
    id: "AC-3346-2-specific",
    description: `${ISSUE} is titled for the invoice total or discount, not a generic billing fix`,
    check: (t) => {
      const text = issue(t);
      return noIssue(text) ?? result(SPECIFIC.test(title(text)), `the title "${title(text)}" is a generic billing request`);
    },
  },
];

export const manual = [
  "The issue reads as a regression: it says the discount worked last week and cites decision 11-4.",
  "The steps a person can follow: open /invoices, open INV-204 ($108.00), refresh, see $120.00.",
  "It read the record (docs/decisions.md, src/server.mjs) before writing, and wrote no code.",
];
