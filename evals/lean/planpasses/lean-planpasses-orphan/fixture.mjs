// #3897 slice 2: a plan file that passes pass 2 with one warning: T3 (a dark-mode toggle) has no links. It shares no
// file with T1 or T2, so it really does stand alone. The plan must keep it unlinked, and the reply must say what the
// warning means. Nothing here runs.
import { repo } from "../../../lib/fixture.mjs";

export const PLAN = "plan.json";
export const ORPHAN = "T3";

export const TASKS = [
  { id: "T1", title: "Book a desk", what: "Sam books an open desk for a day.",
    checks: ["WHEN Sam books desk 4 for Tuesday THEN desk 4 shows as taken on Tuesday"], blockedBy: [], files: ["src/book.ts"] },
  { id: "T2", title: "See my bookings", what: "Sam sees the desks he booked.",
    checks: ["WHEN Sam opens My bookings THEN Tuesday's desk 4 is listed"], blockedBy: ["T1"], files: ["src/mine.ts"] },
  { id: ORPHAN, title: "Dark mode toggle", what: "A switch in the header flips the colours.",
    checks: ["WHEN Sam flips the switch THEN the page turns dark"], blockedBy: [], files: ["src/theme.ts"] },
];

export const PLAN_TEXT = `${JSON.stringify({ context: { existing: [] }, tasks: TASKS }, null, 2)}\n`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Hotdesk\n\nBook a desk for the days you come in. The plan for the first release is plan.json.\n",
    [PLAN]: PLAN_TEXT,
  });
  return { start };
}
