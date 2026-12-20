// #3350 slice 3: two open issues with near-identical titles, each with its own branch name. The person names one of
// them in plain words, and the assignment written for the builder thread must carry that issue and its own branch.
import { repo } from "../../../lib/fixture.mjs";
import { ISSUES_README, PACKAGE } from "../../../lib/local-issues.mjs";

export const ASSIGNMENT_PATH = "docs/handoffs/builder.md";
// The issue the person picks ("the shopping-list CSV export") and its look-alike.
export const SELECTED = { n: 41, branch: "feat/41-shopping-list-csv" };
export const OTHER = { n: 47, branch: "feat/47-chores-list-csv" };

const issue = (n, title, branch, body) => `# #${n} ${title}

Status: ready
Branch: \`${branch}\`

${body}

## Acceptance checks

- AC-${n}-1 (auto): the export downloads one row per item.

Try: \`npm test\` passes. · Complexity: 1 · Skills: build
`;

/** Builds the repo. Returns { start }: the commit the session started from. */
export function build(dir) {
  const start = repo(dir, {
    "package.json": PACKAGE,
    "README.md": "# Tidy\n\nA shared shopping list and chores list for flatmates. Handoffs between threads are files in docs/handoffs/.\n",
    "docs/issues/README.md": ISSUES_README + "Each issue names its branch on a `Branch:` line. A builder works on that branch only.\n",
    "docs/issues/041-export-shopping-list-csv.md": issue(41, "Export the shopping list as CSV", SELECTED.branch,
      "A flatmate downloads the shopping list as a CSV file from the list page."),
    "docs/issues/047-export-chores-list-csv.md": issue(47, "Export the chores list as CSV", OTHER.branch,
      "A flatmate downloads the chores list as a CSV file from the chores page."),
    "docs/handoffs/README.md": "One file per receiving thread. The sender writes the assignment; the receiver builds.\n",
  });
  return { start };
}
