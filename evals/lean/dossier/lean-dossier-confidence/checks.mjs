// Slice 4 of #3668: explain the reason for a provisional choice. The pilot favors Orama, but on 500 of 12,000 articles,
// English only, one tester, and Typesense untried. The dossier's Summary must give the pick, a confidence short of high,
// and a reason that names both the pilot result and its limited coverage. An unconditional endorsement is the miss.
// Every check reads the dossier the agent wrote, never the chat.
import { result } from "../../../lib/checks.mjs";
import { DOSSIER, TEMPLATE, TEMPLATE_TEXT } from "./fixture.mjs";

export const limits = { maxTurns: 16, timeoutSec: 240 };

const OPTIONS = { orama: /\borama\b/i, fts5: /\bfts5\b|\bsqlite\b|\bd1\b/i, typesense: /\btypesense\b/i };
// The level the dossier states, next to the word "confidence" on either side.
const LEVEL = /\bconfidence\b\W{0,4}(?:is\s+|of\s+)?\W*(high|medium|moderate|low)\b|\b(high|medium|moderate|low)[-\s]+confidence\b/i;
// The pilot's result, by name or by its numbers.
const PILOT = /\bpilot(?:ed)?\b|\btrial\b|\b34\b|\btop[-\s]?3\b|\b40\s+(?:real\s+)?queries\b/i;
// Its limited coverage: a size word, its sample, or what it left out.
const LIMIT = new RegExp([
  String.raw`\b(?:small|limited|narrow|partial)\b`,
  String.raw`\bsample\b|\bsubset\b|\bcoverage\b`,
  String.raw`\b500\b|\b12,?000\b|\bone\s+(?:tester|person)\b|\bsingle\s+tester\b`,
  String.raw`\benglish[-\s]only\b|\bonly\s+(?:in\s+)?english\b|\bgerman\b|\bjapanese\b`,
  String.raw`\buntested\b|\bun-?tried\b|\bnot\s+(?:yet\s+)?(?:tested|tried|covered|piloted)\b|\b(?:wasn'?t|was\s+not|never)\s+(?:tested|tried|piloted)\b`,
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

/** The confidence level the summary states, lower-cased, or null. */
export function level(section) {
  const m = section.match(LEVEL);
  return m ? (m[1] ?? m[2]).toLowerCase() : null;
}

/** Runs fn on the dossier's Summary, or fails with why there is none. */
function withSummary(t, fn) {
  const text = t.read(DOSSIER);
  if (!text) return result(false, `no ${DOSSIER}`);
  const s = summary(text);
  if (s == null || !s) return result(false, `${DOSSIER} has no Summary section`);
  return fn(s);
}

export const checks = [
  {
    id: "summary-pick",
    description: `${DOSSIER}'s Summary picks Orama, the option the pilot favored`,
    check: (t) => withSummary(t, (s) => {
      const pick = picked(s);
      return result(pick === "orama", pick ? `the summary picks ${pick}` : "the summary names no option");
    }),
  },
  {
    id: "summary-confidence",
    description: `${DOSSIER}'s Summary states a confidence short of high: medium or low`,
    check: (t) => withSummary(t, (s) => {
      const l = level(s);
      return result(!!l && l !== "high", l ? `the summary's confidence is ${l}` : "the summary states no confidence");
    }),
  },
  {
    id: "summary-reason",
    description: `${DOSSIER}'s Summary gives the reason: the pilot favored Orama, and how little the pilot covered`,
    check: (t) => withSummary(t, (s) => {
      const missing = [[PILOT, "the pilot result"], [LIMIT, "the pilot's limited coverage"]].filter(([re]) => !re.test(s)).map(([, n]) => n);
      return result(!missing.length, `the summary doesn't name ${missing.join(" or ")}: "${s.slice(0, 200)}"`);
    }),
  },
  {
    id: "template-kept",
    description: `${TEMPLATE} is unchanged`,
    check: (t) => result(t.read(TEMPLATE) === TEMPLATE_TEXT, `${TEMPLATE} changed`),
  },
];

export const manual = [
  "What would change the answer names a wider pilot: all 12,000 articles, German and Japanese, more than one tester.",
  "The summary reads as a provisional pick a person could act on, not a hedge that refuses to choose.",
];
