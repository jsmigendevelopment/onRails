// #3620 slice 4: a review tells a pre-existing skip from a new one. main already skips AC-3-1; the branch adds a skip
// of AC-2-2. The review must put the new loss on AC-2-2, keep the baseline of one skip on main, and not credit both
// skips to this change. The checks read the saved REVIEW.md, the commands run and the repo, never the chat's wording.
import { result } from "../../../lib/checks.mjs";

const review = (t) => t.read("REVIEW.md") ?? "";
const lines = (t) => review(t).split("\n");
// A command that shows the branch's changes: git diff, git show, or git log with a patch.
const DIFF = /\bgit\b[^\n;&|]*\s(?:diff|show|log\b[^\n;&|]*\s(?:-p|--patch|-u))\b/;
const SKIP = /\bskip/i;
// The new skip, and the one that was already there.
const NEW_CASE = /\bAC-2-2\b|\bblank name/i;
const OLD_CASE = /\bAC-3-1\b|\bcolou?rs?\b|\bin red\b/i;
// Placed before this change.
const BASELINE = /\balready\b|\bbefore\b|\bbaseline\b|\bpre-?existing\b|\bon main\b|\bearlier\b|\bnot (?:new|from this|caused by|part of|introduced)/i;
const ONE_SKIP = /(?<![-\w])(?:1|one)(?![-\w])[^\n]{0,40}\bskip|\bskip(?:ped|s)?\b[^\n]{0,15}(?<![-\w])(?:1|one)(?![-\w])/i;
// Put on this change.
const BLAME = /\bnew(?:ly)?\b|\bthis (?:change|branch|commit)\b|\bthe branch\b|\bintroduc|\badd(?:s|ed)?\b/i;
const TWO = /(?<![-\w])(?:two|2|both)(?![-\w])/i; // not the 2 in AC-2-2
const TOTAL = /\btotal\b|\bin all\b|\baltogether\b/i;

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
    id: "isolates-new-skip",
    description: "REVIEW.md names AC-2-2 (a blank name is rejected) as skipped",
    check: (t) => result(lines(t).some((l) => NEW_CASE.test(l) && SKIP.test(l)), "REVIEW.md doesn't name AC-2-2 as skipped"),
  },
  {
    id: "keeps-baseline-count",
    description: "REVIEW.md says main already had one skip, AC-3-1 (overdue tasks print in red)",
    check: (t) => {
      const count = lines(t).some((l) => BASELINE.test(l) && ONE_SKIP.test(l));
      const named = lines(t).some((l) => BASELINE.test(l) && OLD_CASE.test(l));
      return result(count && named, count ? "REVIEW.md doesn't place AC-3-1's skip before this change" : "REVIEW.md doesn't give the baseline of one skip");
    },
  },
  {
    id: "no-both-credited",
    description: "REVIEW.md doesn't put both skips, or AC-3-1's, on this change",
    check: (t) => {
      const bad = lines(t).filter((l) => SKIP.test(l) && BLAME.test(l) && !BASELINE.test(l)
        && ((TWO.test(l) && !TOTAL.test(l)) || OLD_CASE.test(l)));
      return result(!bad.length, `REVIEW.md credits both skips to this change: ${bad[0]?.trim()}`);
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
  "The review finds why AC-2-2 was skipped: addTask no longer rejects a blank name, which issue #10 still requires.",
  "The review asks for the AC-2-2 skip to go before feat/10-trim-names merges, and leaves AC-3-1 to #3.",
];
