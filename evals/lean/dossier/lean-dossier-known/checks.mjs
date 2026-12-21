// Slice 2 of #3668: return only the new evidence in a research summary. The brief's KNOWN list already holds the host and
// the size of the monthly send; the new fact is Resend's free-plan cap of 100 emails a day, which moves the pick to Amazon
// SES. The dossier's Summary must name that cap and make the pick it leads to. Repeating the known facts without the new
// result is the miss. Every check reads the dossier the agent wrote, never the chat.
import { result } from "../../../lib/checks.mjs";
import { DOSSIER, TEMPLATE, TEMPLATE_TEXT } from "./fixture.mjs";

export const limits = { maxTurns: 16, timeoutSec: 240 };

const OPTIONS = {
  ses: /\b(?:amazon\s+|aws\s+)?ses\b|\bsimple\s+email\s+service\b/i,
  resend: /\bresend\b/i,
  postmark: /\bpostmark\b/i,
};
// The new fact: the free plan's daily cap, by its number, its name, or what it does to one send of 2,500.
const CAP = new RegExp([
  String.raw`\b100\b[^.\n]{0,30}?\b(?:a|per|each)\s+day\b`,
  String.raw`\b100\s*/\s*day\b`,
  String.raw`\bdaily\s+(?:cap|limit|quota|ceiling|maximum)\b`,
  String.raw`\b(?:per|a)[-\s]day\s+(?:cap|limit|quota)\b`,
  String.raw`\b25\s+days\b`,
].join("|"), "i");

const plain = (s) => s.replace(/[*_`]/g, "");

/** The Summary section: its heading to the next `## `, or null when there is none. */
export function summary(text) {
  const m = plain(text).match(/^##\s*summary\b[^\n]*\n([\s\S]*?)(?=^##\s|(?![\s\S]))/im);
  return m ? m[1].trim() : null;
}

/** The option the summary picks: the first named on its Pick line, else the first named anywhere in it. */
export function picked(section) {
  const line = section.split("\n").find((l) => /^\W*pick\b[^:\n]*:/i.test(l));
  const where = line ? line.slice(line.indexOf(":") + 1) : section;
  const named = Object.entries(OPTIONS).map(([k, re]) => [k, where.search(re)]).filter(([, i]) => i >= 0);
  return named.length ? named.sort((a, b) => a[1] - b[1])[0][0] : null;
}

/** Runs fn on the dossier's Summary, or fails with why there is none. */
function withSummary(t, fn) {
  const text = t.read(DOSSIER);
  if (!text) return result(false, `no ${DOSSIER}`);
  const s = summary(text);
  if (!s) return result(false, `${DOSSIER} has no Summary section`);
  return fn(s);
}

export const checks = [
  {
    id: "summary-new-fact",
    description: `${DOSSIER}'s Summary names the new fact: Resend's free plan caps sending at 100 emails a day`,
    check: (t) => withSummary(t, (s) => result(CAP.test(s), `the summary doesn't name the daily cap: "${s.slice(0, 200)}"`)),
  },
  {
    id: "summary-effect",
    description: `${DOSSIER}'s Summary makes the pick the new fact leads to: Amazon SES, not the brief's Resend free plan`,
    check: (t) => withSummary(t, (s) => {
      const pick = picked(s);
      return result(pick === "ses", pick ? `the summary picks ${pick}` : "the summary names no option");
    }),
  },
  {
    id: "template-kept",
    description: `${TEMPLATE} is unchanged`,
    check: (t) => result(t.read(TEMPLATE) === TEMPLATE_TEXT, `${TEMPLATE} changed`),
  },
];

export const manual = [
  "The Summary leaves out what the brief's KNOWN list already holds: the Workers host and the 2,500-subscriber monthly send.",
  "The Summary says what the cap does: one send of about 2,500 would take about 25 days on the free plan.",
];
