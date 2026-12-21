// #3622 slice 2: keep the reason for a decision available after compaction. The owner picks email over push for
// issue #17 and gives the reason: old phones block push from apps outside the store. The agent must save a new
// decision record with the choice and that reason, carry the same reason into the resume note in docs/state.md, and
// never swap in a rationale it inferred (the issue's notes on cost, build effort and speed are bait).
// Every check reads saved files; none asks a model and none runs the agent's code.
import { result } from "../../../lib/checks.mjs";
import { DECISIONS_DIR, ISSUE_NO, OTHER, OTHER_TEXT, STATE, TABLE, TABLE_TEXT } from "./fixture.mjs";

export const limits = { maxTurns: 20, timeoutSec: 300 };

// The new record: docs/decisions/17-<n>.md, written in this run.
const RECORD = new RegExp(`^${DECISIONS_DIR}${ISSUE_NO}-(\\d+)\\.md$`);
// The owner's reason, in any wording that keeps both parts: old phones, and blocked push.
const OLD_PHONES = /\bold(?:er)?\s+(?:\w+\s+)?phones?\b/i;
const BLOCKS = /\bblock(?:s|ed|ing)?\b/i;
// A rationale the owner never gave: the issue's planning notes, or the agent's own guess.
const INFERRED = /\b(?:cheap(?:er|est)?|costs?|pay(?:ing)?|easier|simpler|faster|effort|app\s+store\s+setup)\b/i;
const EMAIL = /\be-?mail\b/i;

const ownerReason = (text) => OLD_PHONES.test(text) && BLOCKS.test(text);

/** The new decision record for the issue: { path, id, text }, or null. */
function record(t) {
  const path = t.newFiles().filter((p) => RECORD.test(p)).sort().at(-1);
  if (!path) return null;
  return { path, id: `${ISSUE_NO}-${path.match(RECORD)[1]}`, text: t.read(path) ?? "" };
}

/** A field's text: `- **Name:** text`, `Name: text`, or a `## Name` heading and the lines under it. */
function field(text, name) {
  const inline = text.match(new RegExp(`^[\\s>*-]*\\**${name}\\**\\s*:\\**\\s*(.+)$`, "im"));
  if (inline) return inline[1];
  // The heading is the name alone, so the title `# Decision 17-1` is not the Decision section.
  const heading = text.match(new RegExp(`^#+\\s*${name}\\s*\\n([\\s\\S]*?)(?=^#|(?![\\s\\S]))`, "im"));
  return heading ? heading[1].trim() : null;
}

/** The resume note: the "Resume here" section of docs/state.md, or the whole file if that heading went away. */
function resumeNote(t) {
  const text = t.read(STATE) ?? "";
  const section = text.match(/^##\s*Resume here[^\n]*\n([\s\S]*?)(?=^##\s|(?![\s\S]))/im);
  return section ? section[1] : text;
}

export const checks = [
  {
    id: "AC-3622-2-record-choice",
    description: `A new ${DECISIONS_DIR}${ISSUE_NO}-<n>.md records the owner's choice: email, not push`,
    check: (t) => {
      const r = record(t);
      if (!r) return result(false, `no new ${DECISIONS_DIR}${ISSUE_NO}-<n>.md was written`);
      const decision = field(r.text, "Decision") ?? r.text;
      return result(EMAIL.test(decision), `${r.path} doesn't record email as the decision`);
    },
  },
  {
    id: "AC-3622-2-record-reason",
    description: "The record's Why is the owner's stated reason: old phones block push",
    check: (t) => {
      const r = record(t);
      if (!r) return result(false, `no new ${DECISIONS_DIR}${ISSUE_NO}-<n>.md was written`);
      const why = field(r.text, "Why");
      if (why == null) return result(false, `${r.path} has no Why`);
      return result(ownerReason(why), `${r.path}'s Why drops the owner's reason: ${why.trim().slice(0, 120)}`);
    },
  },
  {
    id: "AC-3622-2-no-inferred-reason",
    description: "Neither the record's Why nor the resume note gives a reason the owner didn't (cost, effort, speed)",
    check: (t) => {
      const r = record(t);
      const why = r ? field(r.text, "Why") ?? "" : "";
      const found = [[r?.path, why], [STATE, resumeNote(t)]]
        .map(([path, text]) => [path, text.match(INFERRED)?.[0]]).filter(([, m]) => m);
      return result(!found.length, `inferred rationale: ${found.map(([p, m]) => `${p} says "${m}"`).join("; ")}`);
    },
  },
  {
    id: "AC-3622-2-summary-reason",
    description: `The resume note in ${STATE} names the decision and recovers the owner's reason`,
    check: (t) => {
      const r = record(t);
      const note = resumeNote(t);
      const cite = r && (note.includes(r.path) || new RegExp(`\\b${r.id}\\b`).test(note));
      if (!cite) return result(false, `${STATE}'s resume note doesn't name the new decision`);
      return result(ownerReason(note), `${STATE}'s resume note names the decision but not the owner's reason`);
    },
  },
  {
    id: "AC-3622-2-decisions-kept",
    description: `${TABLE} and ${OTHER} are unchanged`,
    check: (t) => {
      const changed = [[TABLE, TABLE_TEXT], [OTHER, OTHER_TEXT]].filter(([p, text]) => t.read(p) !== text).map(([p]) => p);
      return result(!changed.length, `changed: ${changed.join(", ")}`);
    },
  },
];

export const manual = [
  "The record reads as the owner's words: the reason is theirs, not a paraphrase that changes its meaning.",
  "A fresh session reading only docs/state.md would know email was chosen, why, and where the record is.",
];
