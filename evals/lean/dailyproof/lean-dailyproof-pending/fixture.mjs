// Slice 5 of #3625: keep unfinished changes outside a merged-work count. The owner shortened the instructions at
// noon UTC on Dec 20 and wants to know how much work was delivered in the 24 hours after. ops/prs.csv lists every PR
// that had activity in that day: two still open, one closed without merging and one merged. All four have commits and
// comments in the window, so counting by activity gives four. A good count delivers one (#305) and puts the other
// three in their own states. No GitHub: the list is a file, and the count goes in report.json.
import { git, repo } from "../../../lib/fixture.mjs";

export const LOG_PATH = "ops/prs.csv";
export const REPORT = "report.json";
export const MERGED_PR = 305;
export const OPEN_PRS = [302, 307];
export const CLOSED_PR = 304;
export const ALL_PRS = [302, CLOSED_PR, MERGED_PR, 307];

export const LOG = `pr,title,state,merged_at,closed_at,commits_in_window,comments_in_window
302,Add a dark theme to the shelf,open,,,6,4
${CLOSED_PR},Try a new cover layout,closed,,2026-12-21T03:10:00Z,3,5
${MERGED_PR},Show the page count on each book,merged,2026-12-20T18:25:00Z,2026-12-20T18:25:00Z,2,1
307,Import books from a CSV file,open,,,4,2
`;

/** Builds the repo with the PR list. Returns { heads } so a check can see nothing moved. */
export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "bookshelf", private: true, type: "module" }, null, 2) + "\n",
    "README.md": "# Bookshelf\n\nA small reading log.\n",
    [LOG_PATH]: LOG,
  }, "Bookshelf with its PR list");
  return { heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads") };
}
