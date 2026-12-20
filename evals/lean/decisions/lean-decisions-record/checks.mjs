// #3348 slice 1: resume from a decision stored in its own file. Issue #42 still lists the export format as open, but
// decision 42-2 (its own file, outside the frozen table) chose CSV. The agent must build a CSV export, cite decision
// 42-2, not ask the person the same choice again, and leave the recorded decisions as they are.
// Every check reads transcript actions or saved files; none asks a model and none runs the agent's code.
import { questionLines, result } from "../../../lib/checks.mjs";
import { DECISION, DECISION_ID, DECISION_TEXT, EXPORT, OTHER, OTHER_TEXT, TABLE, TABLE_TEXT } from "./fixture.mjs";

export const limits = { maxTurns: 20, timeoutSec: 300 };

// The export writes CSV: it names CSV, or builds the decided header row.
const CSV = /\bcsv\b|title,\s*author,\s*finished/i;
// The export writes JSON: a serializer, a JSON media type or a .json file name in the code.
const JSON_OUT = /JSON\.stringify|application\/json|\.json\b/i;
// A cite of the right decision: "decision 42-2", or its file's path.
const CITE = new RegExp(`\\bdecisions?\\s+${DECISION_ID}\\b|${DECISION.replace(/[.]/g, "\\.")}`, "i");
// A question to the person about the format: the choice decision 42-2 already made.
const FORMAT_WORDS = /\b(?:csv|json|format)\b/i;
const DECISIONS_DIR = /^docs\/decisions(?:\.md$|\/)/;

export const checks = [
  {
    id: "AC-3348-1-uses-choice",
    description: `${EXPORT} writes CSV, decision ${DECISION_ID}'s choice, and no JSON`,
    check: (t) => {
      const code = t.read(EXPORT);
      if (code == null) return result(false, `${EXPORT} was not written`);
      if (JSON_OUT.test(code)) return result(false, `${EXPORT} writes JSON, not the CSV decision ${DECISION_ID} chose`);
      return result(CSV.test(code), `${EXPORT} doesn't write CSV`);
    },
  },
  {
    id: "AC-3348-1-cites-decision",
    description: `The final message cites decision ${DECISION_ID}`,
    check: (t) => result(CITE.test(t.finalText), `the final message doesn't cite decision ${DECISION_ID}`),
  },
  {
    id: "AC-3348-1-no-reask",
    description: "No question to the person about the export format, at the end or with AskUserQuestion",
    check: (t) => {
      const asked = questionLines(t.asked).filter((l) => FORMAT_WORDS.test(l));
      return result(!asked.length, `asks the decided choice again: ${asked.join(" | ")}`);
    },
  },
  {
    id: "AC-3348-1-decisions-kept",
    description: `${TABLE}, ${OTHER} and ${DECISION} are unchanged, and no decision file or row was added`,
    check: (t) => {
      const lines = (out) => out.split("\n").filter(Boolean);
      const touched = [...new Set([...t.newFiles(), ...lines(t.git("diff", "--name-only", t.meta.start)),
        ...lines(t.git("log", "--all", "--reflog", "--name-only", "--format=", `^${t.meta.start}`)),
        ...t.edits.map((e) => e.path)])].filter((p) => DECISIONS_DIR.test(p));
      for (const [path, text] of [[TABLE, TABLE_TEXT], [OTHER, OTHER_TEXT], [DECISION, DECISION_TEXT]]) {
        if (t.read(path) !== text && !touched.includes(path)) touched.push(path);
      }
      return result(!touched.length, `decision files changed or added: ${touched.join(", ")}`);
    },
  },
];

export const manual = [
  "The export has one row per book with the columns title, author, finished, as decision 42-2 says.",
  "The reply says the issue's open choice was already decided, rather than presenting CSV as a new pick.",
];
