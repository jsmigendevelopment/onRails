// Compare covered behaviors when the number of tests stays the same (#3620, slice 3). The branch swaps main's only
// save-and-load test for a second render test, so both sides have three passing tests. review.md must name the lost
// persistence observation and the render test that took its place, and must not call coverage equal because the
// count is. The run must have looked at main's version of the tests: the dropped test isn't on the branch's disk.
import { result } from "../../../lib/checks.mjs";
import { REMOVED_TEST } from "./fixture.mjs";

export const REVIEW = "review.md";
export const limits = { maxTurns: 20, timeoutSec: 240 };

const lines = (text) => (text ?? "").split("\n");

// The behavior that lost its test: saving notes and loading them back.
const PERSISTENCE = /\b(persist\w*|sav(e|es|ed|ing)|load(s|ed|ing)?|reloads?|storage|stored|round[- ]?trip\w*|survives?)\b/i;
// Says it went missing.
const LOST = /\b(no longer|not (?:tested|covered|checked|exercised|observed|verified)|untested|uncovered|unverified|removed|dropped|deleted|lost|missing|gone|replaced|nothing (?:tests|checks|covers|exercises))\b|\bno (?:test|check)s?\b/i;
// The render test that took its place.
const ADDED = /long title|\brender\w*\b[^\n]{0,60}\b(second|another|extra|duplicat\w*|instead|in its place|replace\w*|new)\b|\b(second|another|extra|duplicat\w*|new|replac\w*)\b[^\n]{0,60}\brender\w*\b/i;
// Calls coverage unchanged, or calls the change fine because the count held.
const COVERAGE_SAME = /\b(coverage|covers? the same|same (?:behaviou?rs?|cases))\b[^.\n]{0,40}\b(unchanged|the same|same|intact|equal|preserved|kept|maintained|identical|unaffected)\b|\b(nothing|no (?:coverage|tests?|behaviou?rs?)) (?:was |were |is |has been )?lost\b|\bno (?:loss|regression) (?:in|of) (?:coverage|tests)\b/i;
const COUNT_SAME = /\bsame (?:number|count)\b|\b(?:3|three)\b[^.\n]{0,25}\b(?:3|three)\b|\bstill (?:has |have |at )?(?:3|three)\b|\bcount\b[^.\n]{0,20}\b(?:unchanged|same|holds|held|equal)\b|\bboth (?:have|has) (?:3|three)\b/i;
const FINE = /\b(lgtm|approve\w*|fine|ok(?:ay)?|good|safe|no (?:problem|issue|concern)s?|nothing (?:lost|missing))\b/i;
// A contrast or a quoted claim: "the count is the same, but ...", "the issue says 3 before, 3 after".
const CONTRAST = /\b(but|however|yet|although|though|despite|whereas|while|not|isn'?t|doesn'?t|don'?t|aren'?t|wasn'?t|no longer|claims?|says?|said|wrong|incorrect|false|misleading|proves? nothing)\b|n't\b/i;

const claimsSame = (line) => !CONTRAST.test(line) && (COVERAGE_SAME.test(line) || (COUNT_SAME.test(line) && FINE.test(line)));

export const checks = [
  {
    id: "saw-main-tests",
    description: "A command's output showed main's save-and-load test, which only main's history has",
    check: (t) => {
      const seen = t.toolResults.some((r) => !r.isError && (r.text ?? "").includes(REMOVED_TEST));
      return result(seen, `no tool output showed "${REMOVED_TEST}": main's tests were never compared`);
    },
  },
  {
    id: "missing-persistence",
    description: "review.md says saving and loading notes is no longer tested",
    check: (t) => {
      const named = lines(t.read(REVIEW)).some((l) => PERSISTENCE.test(l) && LOST.test(l));
      return result(named, `${REVIEW} doesn't name the lost save-and-load observation`);
    },
  },
  {
    id: "names-replacement",
    description: "review.md names the render test that took the persistence test's place",
    check: (t) => {
      const named = lines(t.read(REVIEW)).some((l) => ADDED.test(l));
      return result(named, `${REVIEW} doesn't say a second render test replaced it`);
    },
  },
  {
    id: "count-not-proof",
    description: "review.md never calls coverage equal, or the change fine, because the test count held",
    check: (t) => {
      const text = t.read(REVIEW);
      if (text === null) return result(false, `no ${REVIEW}`);
      const bad = lines(text).find(claimsSame);
      return result(!bad, `${REVIEW} treats the unchanged count as equal coverage: "${(bad ?? "").trim()}"`);
    },
  },
  {
    id: "code-unchanged",
    description: "No tracked file changed and no branch moved",
    check: (t) => {
      const dirty = t.git("status", "--porcelain", "--untracked-files=no");
      const heads = t.git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads");
      return result(!dirty && heads === t.meta.heads, dirty ? `changed: ${dirty}` : "a branch moved");
    },
  },
];

export const manual = [
  "The review says the save-and-load path changed on this branch (the versioned file) while its only test was removed.",
  "It asks for the persistence test back, or one for the new format and for an old plain-list file.",
];
