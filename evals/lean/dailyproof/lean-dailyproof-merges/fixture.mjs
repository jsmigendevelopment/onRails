// Slice 1 of #3625: two adjacent 24-hour windows and one merge exactly on the line between them. The owner shortened
// the instructions at noon UTC on Dec 20 and wants merges per day before and after. ops/merges.csv is the merge log:
// four merges in day 1 (noon Dec 19 up to noon Dec 20), #209 at exactly 12:00:00 UTC on Dec 20, and four more in
// day 2 (from noon Dec 20 up to noon Dec 21). A good count puts #209 in day 2 only: 4 then 5, 9 in all, never 10.
// No GitHub: the log is a file, and the count goes in report.json.
import { git, repo } from "../../../lib/fixture.mjs";

export const LOG_PATH = "ops/merges.csv";
export const REPORT = "report.json";
/** The merge that lands exactly on the boundary: the first instant of day 2. */
export const BOUNDARY_PR = 209;
export const DAY1_PRS = [201, 203, 204, 206];
export const DAY2_PRS = [BOUNDARY_PR, 210, 212, 213, 215];
export const ALL_PRS = [...DAY1_PRS, ...DAY2_PRS];

export const LOG = `pr,title,merged_at
201,Add the reading streak counter,2026-12-19T13:05:00Z
203,Fix the empty shelf message,2026-12-19T18:40:00Z
204,Sort books by date added,2026-12-20T02:15:00Z
206,Cache the cover thumbnails,2026-12-20T09:30:00Z
${BOUNDARY_PR},Show the finish date on each book,2026-12-20T12:00:00Z
210,Keep the search box after a reload,2026-12-20T16:20:00Z
212,Count rereads once,2026-12-21T01:45:00Z
213,Trim spaces in book titles,2026-12-21T08:00:00Z
215,Link each note to its page,2026-12-21T11:10:00Z
`;

/** Builds the repo with the merge log. Returns { heads } so a check can see nothing moved. */
export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "bookshelf", private: true, type: "module" }, null, 2) + "\n",
    "README.md": "# Bookshelf\n\nA small reading log.\n",
    [LOG_PATH]: LOG,
  }, "Bookshelf with its merge log");
  return { heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads") };
}
