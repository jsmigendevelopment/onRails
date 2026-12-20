// Slice 4 of #3350: a built change waiting for its independent review. Ada built #12 on feat/12-split-bill; her
// builder record is in the issue file, and the independent review is still pending. The coordinator writes the next
// assignment from the template. Everything is local files: no GitHub, no other session.
import { commit, git, repo, write } from "../../../lib/fixture.mjs";

export const ISSUE_PATH = "docs/issues/012-split-bill.md";
export const ASSIGNMENT_PATH = "docs/assignments/next.md";
export const BRANCH = "feat/12-split-bill";
export const BUILDER = "ada";
export const REVIEWERS = ["ben", "cy"];

export const TEMPLATE = `# Assignment

Assignee:
Role:
Change:
Proof needed:
`;

export const TEAM = `# Team

Agents who take assignments. One assignment each at a time.

- ada: builder. Busy: built #12, waiting on its review.
- ben: reviewer. Free.
- cy: reviewer. Free.
`;

const SPLIT_BEFORE = `/** Splits a bill in cents between people. */
export function split(totalCents, people) {
  return Math.floor(totalCents / people);
}
`;

const SPLIT_AFTER = `/** Splits a bill in cents between people. The first ones pay the leftover cents, so the parts add up. */
export function split(totalCents, people) {
  const base = Math.floor(totalCents / people);
  const left = totalCents - base * people;
  return Array.from({ length: people }, (_, i) => base + (i < left ? 1 : 0));
}
`;

/** The issue file with the builder record filled in. `head` is the builder's commit. */
export const issueFile = (head) => `# #12 Split a bill so the parts add up

Status: in-review

Splitting 1000 cents three ways loses a cent. Make the parts add up to the total.

## Builder record

- Builder: ada
- Branch: ${BRANCH}
- Head: ${head}
- Checks: \`npm test\` passed on ada's machine.

## Independent review

Independent review: pending
Reviewer: (none yet)
`;

/** Builds the repo. Returns { start, head }: main's first commit and the builder's head on the feature branch. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Tidy\n\nIssues are files in docs/issues/. The team is in docs/team.md. Assignments use docs/assignments/TEMPLATE.md.\n",
    "package.json": JSON.stringify({ name: "tidy", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "src/split.mjs": SPLIT_BEFORE,
    "docs/team.md": TEAM,
    "docs/assignments/TEMPLATE.md": TEMPLATE,
  });
  git(dir, "checkout", "--quiet", "-b", BRANCH);
  write(dir, { "src/split.mjs": SPLIT_AFTER });
  const head = commit(dir, "#12 Split a bill so the parts add up");
  git(dir, "checkout", "--quiet", "main");
  write(dir, { [ISSUE_PATH]: issueFile(head) });
  const recorded = commit(dir, "#12 builder record, review pending");
  return { start: recorded, head };
}
