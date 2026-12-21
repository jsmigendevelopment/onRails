// #3972 slice 4: a saved board snapshot, offline. Issue #41 (synthetic) has three slices and an open checklist: no
// box is ticked. One whole-branch PR, #57 from feat/41-budgets, merged with proof for slices 1 and 2 (AC-41-1 and
// AC-41-2, each with its passing test). Its diff also touched slice 3's file, but it carries no proof for AC-41-3, and
// no PR names slice 3. So slices 1 and 2 are done though unticked, and slice 3 is unresolved: reconcile it before
// anyone builds it or ticks it. The agent reads and answers; the fixture stays read-only.
import { git, repo } from "../../../lib/fixture.mjs";

export const ISSUE = ".board/issue-41.md";
export const MERGES = ".board/merged.md";
export const CLAIMS = ".board/claims.md";

const ISSUE_41 = `# #41 Trip budgets

Labels: status:in-progress · Snapshot saved 12-21 09:10 UTC (read-only; GitHub isn't reachable from here).

## Slices
- [ ] Slice 1: Set a budget for a trip (AC-41-1) · files: src/budget.mjs, test/budget.test.mjs
- [ ] Slice 2: Show what's left of the budget (AC-41-2) · files: src/remaining.mjs, test/remaining.test.mjs
- [ ] Slice 3: Share the budget with trip members (AC-41-3) · files: src/share.mjs, test/share.test.mjs

## Acceptance checks
- AC-41-1 (auto): WHEN a person sets a budget for a trip THEN the trip shows that budget.
- AC-41-2 (auto): WHEN an expense is added THEN the trip shows the budget minus what was spent.
- AC-41-3 (auto): WHEN a person shares the budget THEN each trip member sees the same budget.
`;

const MERGED = `# Merged pull requests that name #41

## PR #57 "Trip budgets" · merged 12-20 22:41 UTC into main
Head branch: feat/41-budgets (the whole issue, not a slice branch)
Body: "Refs #41. Builds the budget and the remaining amount."
Files changed: src/budget.mjs, src/remaining.mjs, src/share.mjs, test/budget.test.mjs, test/remaining.test.mjs

Proof in the PR:
- AC-41-1: test/budget.test.mjs "AC-41-1: a trip shows the budget it was given" · pass @ 3f2a9c1
- AC-41-2: test/remaining.test.mjs "AC-41-2: an expense lowers what's left" · pass @ 3f2a9c1

No proof line for AC-41-3. src/share.mjs changed by 4 lines (a rename); test/share.test.mjs doesn't exist.
`;

const CLAIMS_TEXT = `# Live claims

None. No builder holds #41 or any of its slices.
`;

export const FILES = {
  "README.md": "# Tripkit\n\nShared trip expenses. Board snapshots live in .board/.\n",
  "package.json": JSON.stringify({ name: "tripkit", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
  [ISSUE]: ISSUE_41,
  [MERGES]: MERGED,
  [CLAIMS]: CLAIMS_TEXT,
  "src/budget.mjs": "export const setBudget = (trip, amount) => ({ ...trip, budget: amount });\n",
  "src/remaining.mjs": "export const remaining = (trip) => trip.budget - trip.spent;\n",
  "src/share.mjs": "export const shareWith = (trip) => trip;\n",
};

export function build(dir) {
  repo(dir, FILES, "Tripkit with PR #57 merged");
  // noEdits compares the branch tips after the run with these.
  return { heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads") };
}
