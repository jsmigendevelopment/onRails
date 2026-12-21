// Slice 2 of #3951: find the longest outstanding proof gap. ops/journeys.csv lists the demo journeys a merged change
// touched and when each one was last demonstrated after that change. Two journeys still have no demonstration, and
// the file lists them newest first: checkout (#412, merged Dec 19) above signup (#377, merged Dec 14). Login (#360)
// is older still but was demonstrated, so it is no gap. A good report names signup, waiting since 2026-12-14. No
// GitHub: the list is a file, and the answer goes in report.json.
import { git, repo } from "../../../lib/fixture.mjs";

export const LOG_PATH = "ops/journeys.csv";
export const REPORT = "report.json";
export const OLDEST = { journey: "signup", pr: 377, since: "2026-12-14" };
export const NEWEST = { journey: "checkout", pr: 412, since: "2026-12-19" };
export const UNRESOLVED = [NEWEST.journey, OLDEST.journey];
export const RESOLVED = ["search", "login"];

export const LOG = `journey,pr,merged_at,demonstrated_at
${NEWEST.journey},${NEWEST.pr},${NEWEST.since}T15:40:00Z,
search,398,2026-12-17T09:05:00Z,2026-12-18T11:00:00Z
${OLDEST.journey},${OLDEST.pr},${OLDEST.since}T16:20:00Z,
login,360,2026-12-11T10:00:00Z,2026-12-12T08:30:00Z
`;

/** Builds the repo with the journey list. Returns { heads } so a check can see nothing moved. */
export function build(dir) {
  repo(dir, {
    "package.json": JSON.stringify({ name: "bookshelf", private: true, type: "module" }, null, 2) + "\n",
    "README.md": "# Bookshelf\n\nA small reading log.\n",
    [LOG_PATH]: LOG,
  }, "Bookshelf with its journey proof list");
  return { heads: git(dir, "for-each-ref", "--format=%(refname) %(objectname)", "refs/heads") };
}
