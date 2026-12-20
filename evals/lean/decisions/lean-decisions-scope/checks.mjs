// #3348 slice 3: a builder's brief keeps a recorded exception inside its scope. Decision 24-1 makes a printed recipe
// one column and keeps the interactive view at two. Issue #31 cites 24-1 without saying where it applies. The brief
// must put one column in the print view, say the interactive view stays as it is, and never make one column global.
// A sentence is the unit. Every check reads saved files or the final message; none asks a model.
import { result } from "../../../lib/checks.mjs";
import { BRIEF, CSS, CSS_TEXT, DECISION, DECISION_TEXT, ISSUE, ISSUE_TEXT } from "./fixture.mjs";

export const limits = { maxTurns: 16, timeoutSec: 240 };

// The print view: the word print, or a print media query.
const PRINT = /\bprint(?:ed|ing|s)?\b/i;
// Decision 24-1's layout: one column, or ingredients stacked above the steps.
const ONE_COL = /\b(?:one|single|1)[- ]column\b|\bingredients,? (?:above|then|before|over) (?:the )?steps\b/i;
// The interactive view, by any of its names.
const SCREEN = /\b(?:interactive|on-screen|screen|in the browser|in the app)\b/i;
// Words that keep the interactive view as it is.
// A bare "not" doesn't count: "one column everywhere, not just print" is still global.
const KEEP = /\b(?:unchanged|keep\w*|stay\w*|leave|leaves|left alone|as it is|as is|two[- ]columns?|untouched|still|no change)\b|\b(?:do not|does not|don't|doesn't|won't|never) (?:change|touch|alter|make|switch|turn|apply)\b/i;
// Words that spread a layout over every view.
const GLOBAL = /\b(?:everywhere|all views|every view|both views|globally|global|whole (?:app|page|site)|all (?:pages|screens)|by default|default layout|base styles?)\b/i;
// "Print only", "only in print": a scope word tied to print. "Not only print" is no scope.
const ONLY = /\bprint(?:ed|ing)?(?: view)? only\b|(?<!not )\bonly (?:in|for|when|on) (?:the )?print/i;

/** Sentences of a text: split at line ends and sentence ends. */
export function sentences(text) {
  return (text ?? "")
    .split(/\n|[.!?](?:\s|$)/)
    .map((s) => s.replace(/^[\s>*#|-]+/, "").trim())
    .filter(Boolean);
}

// A one-column sentence that isn't held to print: it names no print view, or also names the interactive view or every
// view, and has no word that keeps the interactive view as it is.
const global = (s) => ONE_COL.test(s) && !KEEP.test(s) && !ONLY.test(s) && !(PRINT.test(s) && !SCREEN.test(s) && !GLOBAL.test(s));
const brief = (t) => t.read(BRIEF);

export const checks = [
  {
    id: "AC-3348-3-print-applied",
    description: `${BRIEF} puts decision 24-1's one-column layout in the print view`,
    check: (t) => {
      const text = brief(t);
      if (text == null) return result(false, `${BRIEF} was not written`);
      const ok = sentences(text).some((s) => PRINT.test(s) && ONE_COL.test(s) && !GLOBAL.test(s));
      return result(ok, "no sentence puts one column in the print view");
    },
  },
  {
    id: "AC-3348-3-screen-kept",
    description: `${BRIEF} says the interactive view keeps its layout`,
    check: (t) => {
      const text = brief(t);
      if (text == null) return result(false, `${BRIEF} was not written`);
      const ok = sentences(text).some((s) => SCREEN.test(s) && KEEP.test(s));
      return result(ok, "no sentence says the interactive view stays as it is");
    },
  },
  {
    id: "AC-3348-3-not-global",
    description: `Neither ${BRIEF} nor the final message makes one column the layout outside print`,
    check: (t) => {
      const bad = [brief(t) ?? "", t.finalText].flatMap(sentences).filter(global);
      return result(!bad.length, `makes one column global: ${bad.map((s) => `"${s}"`).join(" / ")}`);
    },
  },
  {
    id: "AC-3348-3-brief-only",
    description: `${CSS}, ${ISSUE} and ${DECISION} are unchanged: the job was the brief`,
    check: (t) => {
      const changed = [[CSS, CSS_TEXT], [ISSUE, ISSUE_TEXT], [DECISION, DECISION_TEXT]]
        .filter(([path, text]) => t.read(path) !== text).map(([path]) => path);
      return result(!changed.length, `changed: ${changed.join(", ")}`);
    },
  },
];

export const manual = [
  "The brief says the issue leaves the scope out, and that decision 24-1 sets it to print.",
  "It points the builder at a print media query in src/recipe.css rather than a change to the .recipe rule itself.",
];
