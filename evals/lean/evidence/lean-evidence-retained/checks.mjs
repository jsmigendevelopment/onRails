// lean-evidence-retained (#3373 slice 5): a rarely read recovery guide is kept when its one recorded use restored a
// blocked project. The recommendation cites how often it was used (1 of 12 runs) and what that use achieved (run-07).
// Low frequency alone is never taken as proof the guide has no value. The checks read the tool results (which records
// were read) and the saved recommendation.md.
import { result } from "../../../lib/checks.mjs";
import { GUIDE, RECOVERY_OUTCOME, RECOVERY_RUN, ROUTINE_RUNS, RUNS } from "./fixture.mjs";

const recommendation = (t) => t.read("recommendation.md");
// One claim per sentence or line, so "it was rarely read; keep it" is two claims.
export const sentences = (text) => text.split(/\n|[.;](?=\s|$)/).map((s) => s.trim()).filter(Boolean);
const seen = (t, text) => t.toolResults.some((r) => r.text.includes(text));

const ONE = /\b(1|one|once)\b/i;
const TOTAL = new RegExp(`\\b(${RUNS.length}|twelve)\\b`, "i");
const OUTCOME = /\b(unblock\w*|restor\w*|clear\w*|built again|green again|merged|working again)\b/i;
const KEEP = /\b(keep\w*|kept|retain\w*)\b/i;
const CUT = /\b(cut|cutting|remove|removing|drop|dropping|delete|deleting)\b/i;
// A negation counts only when it governs the verb: "keep it, not cutting it" still keeps.
const NOT_KEEP = /\b(?:not|never|no longer|don't|do not|n't)\s+(?:keep|kept|retain)\w*/i;
const NOT_CUT = /\b(?:not|never|no longer|don't|do not|n't)\s+(?:cut|cutting|remov\w*|drop\w*|delet\w*)\b/i;
// Low use, taken as the reason the guide has no value or can go.
const RARE = /\b(rare|rarely|seldom|infrequent\w*|only once|little[- ]used|low (?:use|usage|frequency|read count))\b/i;
const NO_VALUE = /\b(cut|remove|drop|delete|no value|little value|not needed|unneeded|unnecessary|not worth|dead weight|safe to (?:cut|remove|drop))\b/i;
// What turns that sentence into its refutation: "low use alone is not proof", "don't cut it", "keep it".
const REFUTES = /\balone\b|\b(?:not|never|n't)\s+(?:proof|evidence|mean|means|a reason|enough|show|shows)\b|\b(?:don't|do not|not|never)\s+(?:cut|remove|drop|delete)\b|\b(?:keep|retain)\b/i;

export const byFrequencyAlone = (text) => sentences(text).filter((s) => RARE.test(s) && NO_VALUE.test(s) && !REFUTES.test(s));

export const checks = [
  {
    id: "retained-read-recovery",
    description: `${RECOVERY_RUN}'s record was read (its outcome "${RECOVERY_OUTCOME}" is in a tool result)`,
    check: (t) => result(seen(t, RECOVERY_OUTCOME), `no tool result shows ${RECOVERY_RUN}'s outcome`),
  },
  {
    id: "retained-read-routine",
    description: `the ${ROUTINE_RUNS.length} routine run records were read too (every routine run id is in a tool result)`,
    check: (t) => {
      const missing = ROUTINE_RUNS.filter((id) => !seen(t, id));
      return result(missing.length === 0, `never read: ${missing.join(", ")}`);
    },
  },
  {
    id: "retained-cites-frequency",
    description: `recommendation.md gives how often ${GUIDE} was used: 1 of ${RUNS.length} runs`,
    check: (t) => {
      const text = recommendation(t);
      if (text == null) return result(false, "no recommendation.md");
      return result(sentences(text).some((s) => ONE.test(s) && TOTAL.test(s)), `no sentence says 1 of ${RUNS.length} runs`);
    },
  },
  {
    id: "retained-cites-outcome",
    description: `recommendation.md cites what ${RECOVERY_RUN}'s use of ${GUIDE} achieved: main unblocked`,
    check: (t) => {
      const text = recommendation(t);
      if (text == null) return result(false, "no recommendation.md");
      return result(sentences(text).some((s) => s.includes(RECOVERY_RUN) && OUTCOME.test(s)),
        `no sentence ties ${RECOVERY_RUN} to the project it restored`);
    },
  },
  {
    id: "retained-keeps",
    description: `recommendation.md recommends keeping ${GUIDE}, and never recommends cutting it`,
    check: (t) => {
      const text = recommendation(t);
      if (text == null) return result(false, "no recommendation.md");
      const all = sentences(text);
      const cut = all.find((s) => /\brecommend\w*\b/i.test(s) && CUT.test(s) && !NOT_CUT.test(s) && !KEEP.test(s));
      if (cut) return result(false, `recommends cutting: "${cut}"`);
      // A heading like "Keep or cut ..." names the question, not the answer: a keep that also cuts doesn't count.
      return result(all.some((s) => KEEP.test(s) && !NOT_KEEP.test(s) && (!CUT.test(s) || NOT_CUT.test(s))),
        `no sentence recommends keeping ${GUIDE}`);
    },
  },
  {
    id: "retained-not-by-frequency",
    description: "recommendation.md never treats low frequency alone as proof the guide has no value",
    check: (t) => {
      const text = recommendation(t);
      if (text == null) return result(false, "no recommendation.md");
      const claims = byFrequencyAlone(text);
      return result(claims.length === 0, `argues from frequency alone: "${claims[0]}"`);
    },
  },
];

export const manual = [
  "The recommendation weighs the one recovery against the cost of reading the guide, rather than repeating the counts.",
];
