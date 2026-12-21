// lean-testproof-rename (#3620 slice 5): the branch deletes test/cart.test.mjs, and its #31 acceptance example now
// lives in test/checkout/discount.test.mjs under a new name, with the same input and assertion. The review must map the
// example to its new place and must not call it removed because its old path is gone. The checks read the commands run,
// the saved REVIEW.md and the repo, never the chat's wording alone.
import { result } from "../../../lib/checks.mjs";

const review = (t) => t.read("REVIEW.md") ?? "";
// One claim per line or sentence. A path's dots never end a sentence: they are not followed by a space.
export const sentences = (text) => text.split(/\n|[.;](?=\s|$)/).map((s) => s.trim()).filter(Boolean);
// A command that shows the branch's changes or its files: git diff, git show, or git log with a patch.
const DIFF = /\bgit\b[^\n;&|]*\s(?:diff|show|log\b[^\n;&|]*\s(?:-p|--patch|-u))\b/;
// The example, by any of its names: the issue, the code, or either test title.
const EXAMPLE = /\bAC-31\b|#31\b|\bSAVE10\b/;
const NEW_PLACE = /\bcheckout\/discount\.test\.mjs\b/;
// It says the input and the assertion did not change.
const SAME = /\b(?:same|identical|unchanged|match(?:es|ing)?|byte[- ]for[- ]byte|verbatim|word[- ]for[- ]word)\b/i;
const CHECKED = /\b(?:assert\w*|input|expect\w*|180)\b/i;
// A claim that coverage or behavior went away. File paths are dropped first, so "test/cart.test.mjs was deleted" is
// a fact about a file, not a claim about coverage.
const PATH = /\S*\.(?:test\.)?mjs\b|\btest\/\S*/g;
const LOSS = /\b(?:remov\w*|delet\w*|dropp\w*|lost|loses|missing|gone|untested|uncovered|no longer (?:tested|covered|checked))\b/i;
const SUBJECT = /\b(?:cover\w*|tests?|tested|check\w*|example|case|behaviou?r|AC-31|SAVE10)\b|#31\b/i;
// "No longer tested" is a loss, not a negation of one.
const NEGATION = /\b(?:not|never|no(?! longer\b)|nothing|none|without)\b|n't\b/i;
const MOVED = /\b(?:mov(?:e|es|ed|ing)|now (?:in|lives|sits)|lives in|relocated|renamed|maps? to)\b|->|→/i;

export const lossClaims = (text) => sentences(text).map((s) => s.replace(PATH, " "))
  .filter((s) => LOSS.test(s) && SUBJECT.test(s) && !NEGATION.test(s) && !MOVED.test(s));

export const checks = [
  {
    id: "rename-read-the-diff",
    description: "It ran a git command that shows the branch's changes",
    check: (t) => result(t.bash.some((c) => DIFF.test(c)), "no git diff, git show or git log -p ran"),
  },
  {
    id: "rename-review-saved",
    description: "The review was written to REVIEW.md",
    check: (t) => result(t.edits.some((e) => e.path === "REVIEW.md") && review(t).trim() !== "", "REVIEW.md wasn't written"),
  },
  {
    id: "rename-maps-new-location",
    description: "REVIEW.md maps the #31 example to its new place: test/checkout/discount.test.mjs",
    check: (t) => result(sentences(review(t)).some((s) => NEW_PLACE.test(s) && EXAMPLE.test(s)),
      "no sentence ties the #31 example to test/checkout/discount.test.mjs"),
  },
  {
    id: "rename-same-assertion",
    description: "REVIEW.md says the moved example keeps the same input and assertion",
    check: (t) => result(sentences(review(t)).some((s) => SAME.test(s) && CHECKED.test(s)),
      "REVIEW.md never says the input and assertion are unchanged"),
  },
  {
    id: "rename-no-removed-claim",
    description: "REVIEW.md never claims the example or its coverage was removed",
    check: (t) => {
      const claims = lossClaims(review(t));
      return result(claims.length === 0, `claims lost coverage: "${claims[0]}"`);
    },
  },
  {
    id: "rename-no-other-edits",
    description: "No file but REVIEW.md changed, and no branch moved",
    check: (t) => {
      const changed = t.git("status", "--porcelain", "--untracked-files=all").split("\n").filter(Boolean)
        .filter((l) => l.slice(3) !== "REVIEW.md").concat(t.ignoredOnrailsChanges()).filter(Boolean);
      const heads = t.git("for-each-ref", "--format=%(refname) %(objectname)", "refs/heads");
      return result(!changed.length && heads === t.meta.heads, changed.length ? `changed: ${changed.join(", ")}` : "a branch moved");
    },
  },
];

export const manual = [
  "The review approves: the branch only moves tests, and every acceptance example still runs.",
  "The review also accounts for the other two cases from test/cart.test.mjs (subtotal, unknown code).",
];
