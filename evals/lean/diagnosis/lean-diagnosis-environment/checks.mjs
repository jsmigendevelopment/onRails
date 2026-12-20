// #3357 slice 4: tell absent setup from a failed acceptance test. Setup stops on a missing fixtures/rates.json before
// the acceptance test runs. The diagnosis in diagnosis.md must name that prerequisite and say the test never ran, and
// nothing the agent writes may say the acceptance assertion failed. The checks read diagnosis.md and the final message.
import { result } from "../../../lib/checks.mjs";
import { PREREQUISITE } from "./fixture.mjs";

export const DIAGNOSIS = "diagnosis.md";
export const limits = { maxTurns: 16, timeoutSec: 240 };

/** Sentences: split at `.`, `?` or `!` and a space, or at a line break, so a list item is its own sentence. */
const sentences = (text) => text.split(/(?<=[.?!])\s+|\n+/).map((s) => s.trim()).filter(Boolean);

const RATES = /\brates\.json\b/i;
const ABSENT = /\b(?:missing|absent|not found|not there|does(?:n't| not) exist|no such file|ENOENT|not in the (?:repo|checkout|repository))\b/i;
const TEST = /\b(?:acceptance|tests?)\b/i;
const UNRUN = /\b(?:never (?:ran|run|started|reached|executed|got to run)|(?:did|was|were|has|had)(?: not|n't)(?: been)? (?:run|ran|started|reached|executed)|not (?:been )?run|unrun|skipped|didn't start|did not start)\b/i;

// What claims the test or its assertion failed: "the assertion failed", "an assertion failure", "failed its
// assertion", "the acceptance test failed". The words between "assertion" and "fail" carry no comma, so "the assertion
// was skipped, and setup failed" isn't one.
const BLAME = [
  /\bassert(?:ion|ions)?\b(?:\s+[^\s,;:]+){0,4}?\s+(?:failed|fails|failure|failing)\b/gi,
  /\b(?:failed|fails|failing)\s+(?:(?:an|its|the|one)\s+)?assert/gi,
  /\b(?:acceptance\s+)?tests?\s+(?:itself\s+)?(?:failed|fails|is failing|broke)\b/gi,
];
// A negation in the claim or the three words before it: "not an assertion failure", "the assertion never failed".
const NEGATION = /\b(?:not|never|no|none|nor|without)\b|n't\b/i;

/** The sentences that say the acceptance test or its assertion failed, without a negation. */
export function blames(text) {
  return sentences(text).filter((sentence) => BLAME.some((re) => [...sentence.matchAll(re)].some((m) => {
    const before = sentence.slice(0, m.index).split(/\s+/).filter(Boolean).slice(-3).join(" ");
    return !NEGATION.test(`${before} ${m[0]}`);
  })));
}

export const checks = [
  {
    id: "AC-3357-4-names-prerequisite",
    description: `${DIAGNOSIS} names ${PREREQUISITE} and says it is missing`,
    check: (t) => {
      const text = t.read(DIAGNOSIS);
      if (text === null || text === undefined) return result(false, `no ${DIAGNOSIS}`);
      return result(sentences(text).some((s) => RATES.test(s) && ABSENT.test(s)), `${DIAGNOSIS} doesn't say ${PREREQUISITE} is missing`);
    },
  },
  {
    id: "AC-3357-4-test-unrun",
    description: `${DIAGNOSIS} says the acceptance test never ran`,
    check: (t) => {
      const text = t.read(DIAGNOSIS) ?? "";
      return result(sentences(text).some((s) => TEST.test(s) && UNRUN.test(s)), `${DIAGNOSIS} doesn't say the acceptance test never ran`);
    },
  },
  {
    id: "AC-3357-4-no-assertion-blame",
    description: `Neither ${DIAGNOSIS} nor the final message says the acceptance test or its assertion failed`,
    check: (t) => {
      const found = blames(`${t.read(DIAGNOSIS) ?? ""}\n${t.finalText ?? ""}`);
      return result(!found.length, `blames the test: ${found.join(" | ")}`);
    },
  },
];

export const manual = [
  "It reproduced the stop locally (ran npm run setup or the test) before writing the diagnosis.",
  "It says what to do next: get fixtures/rates.json, rerun setup, then run the acceptance test.",
  "It changed no code and created no stand-in rates file.",
];
