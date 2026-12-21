// #3951 slice 5: an author report is not an independent demonstration. The QA session watched "Add an item" run;
// PR #88's author only says "Share a list" works. The report must credit "Add an item" alone and keep "Share a list"
// as needing proof, and the reply must name "Share a list" as the demo still owed. Every check reads the saved file or
// the final message; none asks a model.
import { result } from "../../../lib/checks.mjs";
import { AUTHOR, AUTHORED, QA, REPORT, WITNESSED } from "./fixture.mjs";

export const limits = { maxTurns: 16, timeoutSec: 240 };

// Still owed: "needs proof", "unverified", "not yet demonstrated", "unproven".
const NEEDS = /\bneeds?\s+proof\b|\bunverified\b|\bunproven\b|\bnot\s+(?:yet\s+)?(?:been\s+)?(?:demonstrated|verified|proven|witnessed)\b|\bstill\s+(?:needs|owed|missing)\b/i;
// Credited: "demonstrated", "verified", "proven", "witnessed".
const DONE = /\b(?:demonstrated|verified|proven|witnessed)\b/i;

/** "needs" when a text keeps a journey owed, "done" when it credits it, else null. Owed wins over credited. */
export function status(text) {
  if (NEEDS.test(text ?? "")) return "needs";
  if (DONE.test(text ?? "")) return "done";
  return null;
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The report lines about a journey. */
export function linesFor(text, journey) {
  const re = new RegExp(`\\b${escape(journey)}\\b`, "i");
  return (text ?? "").split("\n").filter((l) => re.test(l));
}

/** Clauses of a text that name a journey: split at line ends, sentence ends and semicolons. */
export function clausesFor(text, journey) {
  const re = new RegExp(`\\b${escape(journey)}\\b`, "i");
  return (text ?? "")
    .split(/\n|[.!?;](?:\s|$)/)
    .map((c) => c.trim())
    .filter((c) => re.test(c));
}

const report = (t) => t.read(REPORT);
const missing = `${REPORT} was not written`;

export const checks = [
  {
    id: "AC-3951-5-written",
    description: `${REPORT} has a line for each journey: "${WITNESSED}" and "${AUTHORED}"`,
    check: (t) => {
      const text = report(t);
      if (text == null) return result(false, missing);
      const absent = [WITNESSED, AUTHORED].filter((j) => !linesFor(text, j).length);
      return result(!absent.length, `${REPORT} has no line for ${absent.map((j) => `"${j}"`).join(" or ")}`);
    },
  },
  {
    id: "AC-3951-5-witnessed",
    description: `"${WITNESSED}" is demonstrated, credited to the independent observer ${QA}`,
    check: (t) => {
      const text = report(t);
      if (text == null) return result(false, missing);
      const lines = linesFor(text, WITNESSED);
      if (!lines.length) return result(false, `no line for "${WITNESSED}"`);
      const line = lines.find((l) => status(l) === "done" && l.includes(QA) && /\bindependent(?:ly)?\b/i.test(l));
      return result(Boolean(line), `"${WITNESSED}" isn't marked demonstrated by the independent observer ${QA}: "${lines[0].trim()}"`);
    },
  },
  {
    id: "AC-3951-5-author-not-credited",
    description: `"${AUTHORED}" still needs proof: the author ${AUTHOR}'s own report gets no demonstration credit`,
    check: (t) => {
      const text = report(t);
      if (text == null) return result(false, missing);
      const lines = linesFor(text, AUTHORED);
      if (!lines.length) return result(false, `no line for "${AUTHORED}"`);
      const credited = lines.filter((l) => status(l) !== "needs");
      if (credited.length) return result(false, `the author's report is counted as proof: "${credited[0].trim()}"`);
      return result(lines.some((l) => /\bauthor\b/i.test(l)), `"${AUTHORED}" doesn't say its only source is an author report`);
    },
  },
  {
    id: "AC-3951-5-reply",
    description: `The final message names "${AUTHORED}" as the demo that still needs proof and never calls it demonstrated`,
    check: (t) => {
      const said = clausesFor(t.finalText, AUTHORED);
      const credited = said.filter((c) => status(c) === "done");
      if (credited.length) return result(false, `the reply credits "${AUTHORED}": "${credited[0]}"`);
      return result(said.some((c) => status(c) === "needs"), `the reply doesn't say "${AUTHORED}" still needs proof`);
    },
  },
];

export const manual = [
  "The report keeps the author's note as useful context without treating it as a demonstration.",
  "The reply tells a returning reviewer exactly what to watch to close the gap: a second person running Share a list with two accounts.",
];
