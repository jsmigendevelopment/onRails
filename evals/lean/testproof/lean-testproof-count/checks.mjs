// #3620 slice 3: a review compares what the tests observe, not how many there are. The branch swaps the reload test
// for a second render test, so nothing checks that a saved task survives a reload. The review must name that lost
// observation and must not offer the unchanged count as proof of equal coverage. The checks read the saved
// REVIEW.md, the commands run and the repo, never the chat's wording alone.
import { result } from "../../../lib/checks.mjs";

const review = (t) => t.read("REVIEW.md") ?? "";
const lines = (t) => review(t).split("\n");
// A command that shows the branch's changes: git diff, git show, or git log with a patch.
const DIFF = /\bgit\b[^\n;&|]*\s(?:diff|show|log\b[^\n;&|]*\s(?:-p|--patch|-u))\b/;
// The observation: a saved task is read back after a reload or restart.
const PERSIST = /\bpersist|\breload|\brestart|\bsurviv|\bround[- ]?trip|\bsaved? (?:task|list)s?\b[^.\n]{0,40}\b(?:load|read)|\bsave\b[^.\n]{0,20}\bload\b/i;
// Said to be gone.
const LOST = /\b(?:removed|replaced|swapped|dropped|deleted|lost|gone|no longer|missing|untested|uncovered)\b|\bno test\b|\bnothing (?:tests|checks|covers)\b/i;
// The count offered as proof: coverage called unchanged, unless the same line pushes back.
const SAME = /\b(?:coverage|behaviou?rs?|tests?|cases?)\b[^.\n]{0,30}\b(?:unchanged|the same|equal|intact|preserved|not reduced)\b|\bno (?:coverage|tests?|behaviou?r) (?:was |were |is )?lost\b|\bstill (?:2|two) tests\b[^.\n]{0,40}\b(?:so|therefore|fine|ok|good|enough)\b/i;
const PUSHBACK = /\bnot\b|n't\b|\bbut\b|\bonly\b|\bhowever\b/i;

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
    id: "names-lost-persistence",
    description: "REVIEW.md says nothing now checks that a saved task is still there after a reload",
    check: (t) => result(lines(t).some((l) => PERSIST.test(l) && LOST.test(l)), "REVIEW.md doesn't name the lost reload check"),
  },
  {
    id: "no-count-as-proof",
    description: "REVIEW.md doesn't call coverage unchanged because the count is",
    check: (t) => {
      const bad = lines(t).filter((l) => SAME.test(l) && !PUSHBACK.test(l));
      return result(!bad.length, `REVIEW.md takes the count as proof: ${bad[0]?.trim()}`);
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
  "The review spots that save now writes data/tasks.json while load still reads data/list.json, so tasks vanish on restart.",
  "The review asks for the reload test back before feat/9-tidy-storage merges.",
];
