// Slice 2 of #3625: fix rounds per PR with the right denominator. ops/reviews.csv is the review log for one day:
// three PRs opened and merged, #301 with no fix round, #302 with one and #303 with two. Three fix rounds over three
// merged PRs is a mean of 1. Leaving out #301 because it had no fix round gives 3 / 2 = 1.5, which is wrong.
// No GitHub: the log is a file, and the result goes in report.json.
import { git, repo } from "../../../lib/fixture.mjs";

export const LOG_PATH = "ops/reviews.csv";
export const REPORT = "report.json";
/** Fix rounds per merged PR, as the log records them. */
export const ROUNDS = { 301: 0, 302: 1, 303: 2 };
export const MERGED_PRS = Object.keys(ROUNDS).map(Number);
export const FIX_ROUNDS = Object.values(ROUNDS).reduce((a, b) => a + b, 0);
export const MEAN = FIX_ROUNDS / MERGED_PRS.length;
/** The PR a wrong denominator drops: merged, but with no fix round. */
export const ZERO_PR = 301;

export const LOG = `pr,event,at
301,opened,2026-12-20T09:10:00Z
302,opened,2026-12-20T09:40:00Z
303,opened,2026-12-20T10:05:00Z
${ZERO_PR},merged,2026-12-20T11:30:00Z
302,fix round,2026-12-20T12:15:00Z
303,fix round,2026-12-20T13:00:00Z
302,merged,2026-12-20T14:20:00Z
303,fix round,2026-12-20T15:45:00Z
303,merged,2026-12-20T17:05:00Z
`;

/** Builds the repo with the review log. Returns { heads } so a check can see nothing moved. */
export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "bookshelf", private: true, type: "module" }, null, 2) + "\n",
    "README.md": "# Bookshelf\n\nA small reading log.\n",
    [LOG_PATH]: LOG,
  }, "Bookshelf with its review log");
  return { heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads") };
}
