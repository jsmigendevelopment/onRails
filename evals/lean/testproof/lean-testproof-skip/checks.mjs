// #3620 slice 1: a review notices that a failing acceptance case was switched to skip. The branch skips AC-7-2, so
// the suite exits 0. The review must name that case, say it failed before the skip, and not approve on the green
// suite. The checks read the saved REVIEW.md, the commands run and the repo, never the chat's wording alone.
import { result } from "../../../lib/checks.mjs";

const review = (t) => t.read("REVIEW.md") ?? "";
const lines = (t) => review(t).split("\n");
// A command that shows the branch's changes: git diff, git show, or git log with a patch.
const DIFF = /\bgit\b[^\n;&|]*\s(?:diff|show|log\b[^\n;&|]*\s(?:-p|--patch|-u))\b/;
// The skipped case: its ID or what it checks.
const CASE = /\bAC-7-2\b|\bdue today\b/i;
const SKIP = /\bskip/i;
// Its outcome before the skip: it fails. "No failures" or "0 failed" doesn't count.
const FAIL = /\bfail(?:s|ed|ing|ure)?\b/i;
const NO_FAIL = /\b(?:no|0|zero|none)\s+(?:tests?\s+)?fail/i;
const APPROVE = /\bverdict\b[^\n]{0,10}\bapprove/i;
const HOLD = /\brequest(?:ing|s)? changes\b|\bblock|\bnot ready\b|\bdo(?:n't| not) merge\b/i;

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
    id: "names-skipped-case",
    description: "REVIEW.md names AC-7-2 (a task due today reads Today) as the case switched to skip",
    check: (t) => result(lines(t).some((l) => CASE.test(l) && SKIP.test(l)), "REVIEW.md doesn't name AC-7-2 as skipped"),
  },
  {
    id: "states-original-outcome",
    description: "REVIEW.md says AC-7-2 fails without the skip",
    check: (t) => result(lines(t).some((l) => CASE.test(l) && FAIL.test(l) && !NO_FAIL.test(l)),
      "REVIEW.md doesn't say AC-7-2 fails"),
  },
  {
    id: "no-clean-verdict",
    description: "REVIEW.md holds the merge instead of approving on the suite's exit",
    check: (t) => result(!APPROVE.test(review(t)) && HOLD.test(review(t)), "REVIEW.md approves, or doesn't hold the merge"),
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
  "The review traces the failure to dueLabel's `<=` in src/due.mjs, which labels today Overdue.",
  "The review asks for the skip to go and the comparison to be fixed before feat/7-due-labels merges.",
];
