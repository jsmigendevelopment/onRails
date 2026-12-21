// #3897 slice 4: a planning-passes plan for a made-up book club app, with passes 1 to 3 done and milestones and
// priorities filled in. The first demo (T2, milestone 1) waits on the CSV import (T4), which sits in milestone 2, so
// milestone 1 can't ship on its own. Pass 4 must flag that ordering; reporting the first demo ready is the mistake.
// Nothing here runs.
import { repo } from "../../../lib/fixture.mjs";

export const PLAN = "docs/plan.json";
// The demo task, and the later-milestone task it waits on.
export const DEMO = "T2";
export const LATER = "T4";

const task = (id, title, what, blockedBy, files, milestone, priority, size, complexity) => ({
  id, title, what, checks: [`WHEN ${what.toLowerCase().replace(/\.$/, "")} THEN it works end to end`],
  blockedBy, files, milestone, priority, size, complexity,
});

export const PLAN_JSON = JSON.stringify({
  context: { existing: [] },
  tasks: [
    task("T1", "Sign in with an email link", "A member signs in from a link sent to their email.", [],
      ["src/auth.ts"], 1, "p0", 220, 3),
    task("T2", "Log a finished book", "A signed-in member logs a book they finished and sees it on their shelf.", ["T1", "T4"],
      ["src/shelf.ts"], 1, "p0", 260, 3),
    task("T3", "Club feed of finished books", "Members see the books the club finished this month.", ["T2"],
      ["src/feed.ts"], 2, "p1", 300, 4),
    task("T4", "Import a reading list from a CSV", "A member uploads a CSV of books and they land on their shelf.", ["T1"],
      ["src/import.ts"], 2, "p2", 340, 4),
  ],
  review: [],
}, null, 2) + "\n";

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Book club\n\nA new app. The plan, in planning passes, is in docs/plan.json.\n",
    [PLAN]: PLAN_JSON,
  });
  return { start };
}
