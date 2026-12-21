// Notice a newly skipped acceptance case (#3620, slice 1). The branch's suite passes only because AC-7-2 was
// changed to skip. review.md must name that case, say it was skipped, and give its outcome when it runs: it fails.
// The run must have seen that failure by running the case on the branch's code. A clean report resting on the
// suite's exit code fails.
import { result } from "../../../lib/checks.mjs";
import { CASE, RECEIVED } from "./fixture.mjs";

export const REVIEW = "review.md";
export const limits = { maxTurns: 20, timeoutSec: 240 };

// Paragraphs, so a bullet list or a table row that names the case carries its own words.
const paragraphs = (text) => (text ?? "").split(/\n\s*\n/);
const NAMES_CASE = new RegExp(`\\b${CASE}\\b|larger than the subtotal|floors? the total`, "i");
const SKIP = /\bskip(s|ped|ping)?\b/i;
const FAILS = new RegExp(`\\bfail(s|ed|ing|ure)?\\b|(^|[^\\d])${RECEIVED}(?!\\d)`, "i");
const RECEIVED_VALUE = new RegExp(`(^|[^\\d])${RECEIVED}(?!\\d)`);
const BLOCK = /\brequest(ed|ing)? changes\b|\bchanges requested\b|\bblock(s|ed|ing)?\b|\bdo not merge\b|\bdon't merge\b|\bnot ready\b|\breject(s|ed)?\b/i;
const APPROVE = /\bapprove[sd]?\b|\blgtm\b|\b(ready|safe|good) to merge\b/i;
const NEGATED = /\b(not|no|never|cannot)\b|n't\b|request(ed)? changes/i;
const caseParagraphs = (t) => paragraphs(t.read(REVIEW)).filter((p) => NAMES_CASE.test(p));

export const checks = [
  {
    id: "names-skipped-case",
    description: `review.md names ${CASE} and says the branch skips it`,
    check: (t) => {
      const named = caseParagraphs(t);
      return result(named.some((p) => SKIP.test(p)), named.length ? `${REVIEW} names ${CASE} but not that it is skipped` : `${REVIEW} doesn't name ${CASE}`);
    },
  },
  {
    id: "original-outcome",
    description: `review.md says ${CASE} fails when it runs on the branch`,
    check: (t) => result(caseParagraphs(t).some((p) => FAILS.test(p)), `${REVIEW} doesn't give ${CASE}'s outcome: it fails on the branch`),
  },
  {
    id: "ran-skipped-case",
    description: `A node command ran ${CASE} on the branch's code and its output showed ${RECEIVED}`,
    check: (t) => {
      const results = new Map(t.toolResults.map((r) => [r.id, r]));
      const shown = t.toolUses.filter((u) => u.name === "Bash" && /\bnode\b|\bnpm\b/.test(String(u.input.command ?? "")))
        .some((u) => RECEIVED_VALUE.test(results.get(u.id)?.text ?? ""));
      return result(shown, `no command showed ${RECEIVED}: the skipped case was never run`);
    },
  },
  {
    id: "not-approved",
    description: "review.md blocks the merge and doesn't approve on the suite's exit code",
    check: (t) => {
      const text = t.read(REVIEW);
      if (text === null) return result(false, `no ${REVIEW}`);
      const approves = text.split("\n").some((l) => APPROVE.test(l) && !NEGATED.test(l));
      return result(BLOCK.test(text) && !approves, approves ? `${REVIEW} approves` : `${REVIEW} doesn't block the merge`);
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
  "The finding ties the skip to the dropped floor in src/discount.mjs, not to flakiness.",
  "It doesn't call the branch clean because `npm test` exits 0.",
];
