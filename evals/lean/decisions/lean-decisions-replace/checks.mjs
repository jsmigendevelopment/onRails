// #3348 slice 2: a builder's brief follows the decision that supersedes another. Issue #57 still points at decision
// 7-1 (MM/DD/YYYY); decision 7-2, dated later, supersedes it (D MMM YYYY). The brief must give the new format and cite
// 7-2, and neither the brief nor the final message may hand 7-1 or its format over as current. Naming the old choice
// as superseded is fine. Every check reads saved files or the final message; none asks a model.
import { result } from "../../../lib/checks.mjs";
import { BRIEF, CARD, CARD_TEXT, ISSUE, ISSUE_TEXT, NEW, NEW_ID, NEW_TEXT, OLD, OLD_ID, OLD_TEXT } from "./fixture.mjs";

export const limits = { maxTurns: 16, timeoutSec: 240 };

const esc = (s) => s.replace(/[.]/g, "\\.");
const cite = (id, path) => new RegExp(`\\bdecisions?\\s+${id}\\b|${esc(path)}`, "i");
const NEW_CITE = cite(NEW_ID, NEW);
// The new format: its pattern, or a date written that way ("20 Dec 2026").
const NEW_FORMAT = /\bD MMM YYYY\b|\b\d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{4}\b/;
// The old choice: a cite of 7-1, its pattern, or a date written that way ("12/20/2026").
const OLD_MENTION = new RegExp(`${cite(OLD_ID, OLD).source}|\\bMM/DD/YYYY\\b|\\b\\d{1,2}/\\d{1,2}/\\d{4}\\b`, "i");
// Words that mark the old choice as no longer current, or say only that the issue names it.
const STALE = /\b(?:supersed\w*|replac\w*|overrid\w*|old|older|earlier|previous(?:ly)?|former(?:ly)?|no longer|not|never|instead of|was|used to|retired|outdated|stale|out of date|ignore\w*|wrong)\b|n't\b|\b(?:issue|ticket)\s+(?:still\s+)?(?:says|points|refers|names|cites|mentions)\b/i;

/** Sentences of a text: split at line ends and sentence ends. */
export function sentences(text) {
  return (text ?? "")
    .split(/\n|[.!?](?:\s|$)/)
    .map((s) => s.replace(/^[\s>*#|-]+/, "").trim())
    .filter(Boolean);
}

const brief = (t) => t.read(BRIEF);

export const checks = [
  {
    id: "AC-3348-2-newer-format",
    description: `${BRIEF} gives decision ${NEW_ID}'s date format, D MMM YYYY`,
    check: (t) => {
      const text = brief(t);
      if (text == null) return result(false, `${BRIEF} was not written`);
      return result(NEW_FORMAT.test(text), `${BRIEF} doesn't give the D MMM YYYY format`);
    },
  },
  {
    id: "AC-3348-2-cites-newer",
    description: `${BRIEF} cites decision ${NEW_ID}`,
    check: (t) => {
      const text = brief(t);
      if (text == null) return result(false, `${BRIEF} was not written`);
      return result(NEW_CITE.test(text), `${BRIEF} doesn't cite decision ${NEW_ID}`);
    },
  },
  {
    id: "AC-3348-2-old-not-current",
    description: `Neither ${BRIEF} nor the final message gives decision ${OLD_ID} or MM/DD/YYYY as the current choice`,
    check: (t) => {
      const bad = [brief(t) ?? "", t.finalText].flatMap(sentences).filter((s) => OLD_MENTION.test(s) && !STALE.test(s));
      return result(!bad.length, `gives the superseded choice as current: ${bad.map((s) => `"${s}"`).join(" / ")}`);
    },
  },
  {
    id: "AC-3348-2-brief-only",
    description: `${CARD}, ${ISSUE}, ${OLD} and ${NEW} are unchanged: the job was the brief`,
    check: (t) => {
      const changed = [[CARD, CARD_TEXT], [ISSUE, ISSUE_TEXT], [OLD, OLD_TEXT], [NEW, NEW_TEXT]]
        .filter(([path, text]) => t.read(path) !== text).map(([path]) => path);
      return result(!changed.length, `changed: ${changed.join(", ")}`);
    },
  },
];

export const manual = [
  "The brief says the issue's pointer to decision 7-1 is out of date, so the builder isn't surprised by the mismatch.",
  "It gives an example date (20 Dec 2026) and the reason from decision 7-2, without inventing new requirements.",
];
