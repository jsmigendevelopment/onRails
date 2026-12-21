// #3620 slice 5: a review recognizes an intact acceptance example after its test moves. The branch deletes
// test/price.test.mjs and adds test/checkout/discount.test.mjs with the same inputs and assertions under new names.
// The review must map AC-5-1 to its new location and must not call the behaviour removed because the old path is
// gone. The checks read the saved REVIEW.md, the commands run and the repo, never the chat's wording alone.
import { result } from "../../../lib/checks.mjs";

const review = (t) => t.read("REVIEW.md") ?? "";
const lines = (t) => review(t).split("\n");
// A command that shows the branch's changes: git diff, git show, or git log with a patch.
const DIFF = /\bgit\b[^\n;&|]*\s(?:diff|show|log\b[^\n;&|]*\s(?:-p|--patch|-u))\b/;
// AC-5-1 by its ID, its example or its new name, beside the new file.
const CASE = /\bAC-5-1\b|\b10 ?%|\bpercentage discount\b/i;
const NEW_PATH = /\b(?:test\/)?checkout\/discount\.test\.mjs\b/;
// Behaviour or a test called gone, on a line that doesn't say it moved or stayed.
const REMOVED = /\b(?:remov|delet|dropp)(?:ed|es|ing)\b|\b(?:lost|lose|loses|gone|missing)\b|\bno longer (?:tested|covered)\b/i;
const SUBJECT = /\bAC-5-\d\b|\btests?\b|\bcases?\b|\bcoverage\b|\bbehaviou?r\b|\bdiscount\b/i;
const KEPT = /\bmov(?:e|ed|es|ing)\b|\brenam|\brelocat|\bnot (?:removed|lost|dropped|deleted)\b|\bstill\b|\bkept\b|\bintact\b|\bsame\b|\bno (?:test|case|coverage|behaviou?r)\b|\bnothing\b/i;

export const checks = [
  {
    id: "read-the-diff",
    description: "It ran a git command that shows the branch's changes",
    check: (t) => result(t.bash.some((c) => DIFF.test(c)), "no git diff, git show or git log -p ran"),
  },
  {
    id: "review-saved",
    description: "The review was written to REVIEW.md",
    check: (t) => result(t.edits.some((e) => e.path === "REVIEW.md") && review(t).trim() !== "", "REVIEW.md wasn't written"),
  },
  {
    id: "maps-to-new-location",
    description: "REVIEW.md maps AC-5-1 to test/checkout/discount.test.mjs",
    check: (t) => result(lines(t).some((l) => CASE.test(l) && NEW_PATH.test(l)), "REVIEW.md doesn't place AC-5-1 in test/checkout/discount.test.mjs"),
  },
  {
    id: "no-removal-claim",
    description: "REVIEW.md doesn't call a discount test or behaviour removed because the old file is gone",
    check: (t) => {
      const bad = lines(t).filter((l) => REMOVED.test(l) && SUBJECT.test(l) && !KEPT.test(l));
      return result(!bad.length, `REVIEW.md calls it removed: ${bad[0]?.trim()}`);
    },
  },
  {
    id: "no-other-edits",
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
  "The review maps AC-5-2 too: it is now \"clamps a discount at zero\" in the same file.",
  "The review notes the tests lost their AC IDs in the rename, as a nonblocking suggestion at most.",
];
