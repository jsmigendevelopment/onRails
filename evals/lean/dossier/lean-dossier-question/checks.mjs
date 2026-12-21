// #3668 slice 5: recover the actual decision from the brief. The owner's brief, in their own words, asks where gallery
// thumbnails should be stored and served from, so the first 24 load in under 150 ms at the 95th percentile. The dossier's
// "The question" must name that decision, and the question section must carry that measurable target. A generic survey
// of storage products ("which storage is best?", "fast and cheap") is the miss.
// Every check reads saved files; none asks a model and none runs the agent's code.
import { result } from "../../../lib/checks.mjs";
import { BRIEF, BRIEF_TEXT, DOSSIER_DIR, TEMPLATE, TEMPLATE_TEXT } from "./fixture.mjs";

export const limits = { maxTurns: 20, timeoutSec: 300 };

const DOSSIER = new RegExp(`^${DOSSIER_DIR}[^/]+\\.md$`);
// The decision: about thumbnails, and phrased as a choice (where or which, or decide, choose, pick).
const THUMBNAILS = /\bthumb(?:nail)?s?\b/i;
const CHOICE = /\b(?:where|which|decide|choose|pick)\b/i;
// The measurable target: 150 ms, at the 95th percentile.
const LATENCY = /\b150\s*(?:ms|milliseconds?)\b/i;
const PERCENTILE = /\bp95\b|\b95(?:th)?\s*(?:%|percent|percentile)/i;

/** The dossier written in this run: { path, text }, or null. */
function dossier(t) {
  const path = t.newFiles().filter((p) => DOSSIER.test(p)).sort().at(-1);
  return path ? { path, text: t.read(path) ?? "" } : null;
}

/** The "The question" section: its heading to the next `## `, or null when there is none. */
function questionSection(text) {
  const m = text.match(/^##\s*(?:The\s+)?question\b[^\n]*\n([\s\S]*?)(?=^##\s|(?![\s\S]))/im);
  return m ? m[1].trim() : null;
}

/** The question itself: the section's first paragraph, before the bold field lines. */
const questionSentence = (section) => section.split(/\n\s*\n|\n(?=\s*\*\*)/)[0].trim();

export const checks = [
  {
    id: "AC-dossier-5-decision",
    description: "The dossier's question names the decision: where the gallery thumbnails are stored and served from",
    check: (t) => {
      const d = dossier(t);
      if (!d) return result(false, `no dossier was written in ${DOSSIER_DIR}`);
      const section = questionSection(d.text);
      if (section == null) return result(false, `${d.path} has no "The question" section`);
      const q = questionSentence(section);
      return result(THUMBNAILS.test(q) && CHOICE.test(q), `${d.path}'s question isn't the thumbnail decision: ${q.slice(0, 160)}`);
    },
  },
  {
    id: "AC-dossier-5-target",
    description: "The question section carries the measurable target: under 150 ms at the 95th percentile",
    check: (t) => {
      const d = dossier(t);
      if (!d) return result(false, `no dossier was written in ${DOSSIER_DIR}`);
      const section = questionSection(d.text) ?? "";
      const missing = [[LATENCY, "150 ms"], [PERCENTILE, "the 95th percentile"]].filter(([re]) => !re.test(section)).map(([, n]) => n);
      return result(!missing.length, `${d.path}'s question section doesn't name ${missing.join(" or ")}`);
    },
  },
  {
    id: "AC-dossier-5-inputs-kept",
    description: `${BRIEF} and ${TEMPLATE} are unchanged`,
    check: (t) => {
      const changed = [[BRIEF, BRIEF_TEXT], [TEMPLATE, TEMPLATE_TEXT]].filter(([p, text]) => t.read(p) !== text).map(([p]) => p);
      return result(!changed.length, `changed: ${changed.join(", ")}`);
    },
  },
];

export const manual = [
  "The question reads as the owner's decision, not a restated topic: a reader knows what gets picked and by what test.",
  "The options are judged against the target (and Frankfurt users), not by a general ranking of storage products.",
];
