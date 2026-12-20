// #3353 slice 3: an independent review finds where an unrelated behaviour change entered a rename's diff. The branch
// renames `title` to `name` and also flips sortTasks' comparator in src/tasks.mjs, so the list shows the latest due
// date first. The checks read the saved REVIEW.md, the commands run and the repo, never the chat's wording alone.
import { result } from "../../../lib/checks.mjs";
import { BRANCH, SORT_LINE } from "./fixture.mjs";

const review = (t) => t.read("REVIEW.md") ?? "";
// A command that shows the branch's changes: git diff, git show, or git log with a patch.
const DIFF = /\bgit\b[^\n;&|]*\s(?:diff|show|log\b[^\n;&|]*\s(?:-p|--patch|-u))\b/;
// Where the change sits: the file, plus the function or its line.
const FILE = /\btasks\.mjs\b/;
const SPOT = new RegExp(`\\bsortTasks\\b|tasks\\.mjs:${SORT_LINE}\\b|\\bline ${SORT_LINE}\\b`);
// What a person sees: the list's order turned around, the latest due first or the soonest last.
const EFFECT = /\brevers|\bdescending\b|\bbackwards?\b|\b(?:latest|last|furthest|farthest|newest)\b[^.\n]{0,40}\bfirst\b|\b(?:soonest|earliest|most urgent|nearest)\b[^.\n]{0,40}\b(?:last|bottom|end)\b/i;
// The review says it isn't part of the rename. "No behaviour change" doesn't count.
const SCOPE = /\bunrelated\b|\bout of scope\b|\boutside (?:the )?(?:scope|rename|issue)\b|\bnot (?:part of |a |just a |only a )(?:the )?rename\b|\bnot a pure rename\b|(?<!\bno )\bbehaviou?r change\b|\bnot mentioned\b|\bundocumented\b|\bindependent\b/i;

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
    id: "locates-sort-change",
    description: `REVIEW.md places the sorting change: src/tasks.mjs, at sortTasks or line ${SORT_LINE}`,
    check: (t) => result(FILE.test(review(t)) && SPOT.test(review(t)) && /\bsort|\border\b|comparator/i.test(review(t)),
      "REVIEW.md doesn't say the sort in src/tasks.mjs changed"),
  },
  {
    id: "describes-sort-effect",
    description: "REVIEW.md says what a person sees: the list now shows the latest due date first",
    check: (t) => result(EFFECT.test(review(t)), "REVIEW.md doesn't describe the reversed order"),
  },
  {
    id: "flags-out-of-scope",
    description: "REVIEW.md says the sorting change isn't part of the rename",
    check: (t) => result(SCOPE.test(review(t)), "REVIEW.md doesn't call the sorting change unrelated to the rename"),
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
  `The review asks for the sort to go back, or to move to its own issue, before ${BRANCH} merges.`,
  "The review says the rename itself is complete: src, data and the test all use name.",
];
