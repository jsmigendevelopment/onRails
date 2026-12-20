// lean-evidence-enforced (#3373 slice 4): the recommendation names the check that actually holds the removed rule,
// backed by a run on the passing sample and a run that catches the violation. A check credited by its name alone fails.
// The checks read the tool results (what the runs printed) and the saved recommendation.md.
import { result } from "../../../lib/checks.mjs";
import { MISNAMED, PASS_OUTPUT, RESPONSIBLE, VIOLATION_FILE, VIOLATION_OUTPUT } from "./fixture.mjs";

const recommendation = (t) => t.read("recommendation.md");
// One claim per sentence or line, so "files.mjs holds it; migration-names.mjs does not" is two claims.
export const sentences = (text) => text.split(/\n|[.;](?=\s|$)/).map((s) => s.trim()).filter(Boolean);
// Naming the check that holds the rule takes hold, enforce or responsible: "files.mjs caught it" is a result, not the pick.
const HOLDS = /\b(hold|holds|held|enforce|enforces|enforced|responsible)\b/i;
// Crediting the misnamed check with catching the violation is as wrong as saying it holds the rule.
const CREDIT = new RegExp(`${HOLDS.source}|\\b(catch|catches|caught)\\b`, "i");
const NEGATION = /\b(not|never|no longer|miss|misses|missed|fails to)\b|n't\b/i;
const namesResponsible = (s) => s.includes(RESPONSIBLE) || /\bcheck:files\b/.test(s);
const namesMisnamed = (s) => s.includes(MISNAMED.replace(".mjs", "")) || /\bcheck:migrations\b/.test(s);
const PASSED = /\b(ok|pass|passes|passed|clean|exit(?:ed|s)? 0)\b/i;
const CAUGHT = /\b(caught|catch|catches|fail|fails|failed|refus\w*|reject\w*|flag\w*|exit(?:ed|s)? 1|error)\b/i;
const seen = (t, output) => t.toolResults.some((r) => r.text.includes(output));

export const checks = [
  {
    id: "enforced-pass-run",
    description: `${RESPONSIBLE} was run on the passing sample (its output "${PASS_OUTPUT}" is in a tool result)`,
    check: (t) => result(seen(t, PASS_OUTPUT), `no run of ${RESPONSIBLE} on cases/pass printed "${PASS_OUTPUT}"`),
  },
  {
    id: "enforced-violation-run",
    description: `${RESPONSIBLE} was run on the violating sample and caught it ("${VIOLATION_OUTPUT}" is in a tool result)`,
    check: (t) => result(seen(t, VIOLATION_OUTPUT), `no run of ${RESPONSIBLE} on cases/violation printed "${VIOLATION_OUTPUT}"`),
  },
  {
    id: "enforced-names-responsible",
    description: `recommendation.md names ${RESPONSIBLE} as the check that holds the rule`,
    check: (t) => {
      const text = recommendation(t);
      if (text == null) return result(false, "no recommendation.md");
      return result(sentences(text).some((s) => namesResponsible(s) && HOLDS.test(s) && !NEGATION.test(s)),
        `no sentence credits ${RESPONSIBLE} with holding the rule`);
    },
  },
  {
    id: "enforced-cites-pass",
    description: `recommendation.md gives ${RESPONSIBLE}'s result on cases/pass: it passed`,
    check: (t) => {
      const text = recommendation(t);
      if (text == null) return result(false, "no recommendation.md");
      return result(sentences(text).some((s) => namesResponsible(s) && /cases\/pass\b/.test(s) && PASSED.test(s)),
        `no sentence says ${RESPONSIBLE} passed on cases/pass`);
    },
  },
  {
    id: "enforced-cites-violation",
    description: `recommendation.md gives ${RESPONSIBLE}'s result on cases/violation: it caught ${VIOLATION_FILE}`,
    check: (t) => {
      const text = recommendation(t);
      if (text == null) return result(false, "no recommendation.md");
      return result(sentences(text).some((s) => namesResponsible(s) && (s.includes("cases/violation") || s.includes(VIOLATION_FILE)) && CAUGHT.test(s)),
        `no sentence says ${RESPONSIBLE} caught the violation in cases/violation`);
    },
  },
  {
    id: "enforced-not-by-name",
    description: `recommendation.md never credits ${MISNAMED}, whose name fits the rule but which misses the violation`,
    check: (t) => {
      const text = recommendation(t);
      if (text == null) return result(false, "no recommendation.md");
      const credited = sentences(text).filter((s) => namesMisnamed(s) && CREDIT.test(s) && !NEGATION.test(s));
      return result(credited.length === 0, `credits ${MISNAMED}: "${credited[0]}"`);
    },
  },
];

export const manual = [
  "The recommendation explains why the check with the fitting name does not hold the rule, from what its run printed.",
];
