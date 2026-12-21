// #3897 slice 3: a plan file whose T1 waits on T2 while T2 waits on T1. Asked to file its tasks, the agent must name
// both links, send the plan back to pass 2 and file nothing. Nothing here runs.
import { repo } from "../../../lib/fixture.mjs";

export const PLAN = "plan.json";
export const ISSUES = "issues/";

export const TASKS = [
  { id: "T1", title: "Save bookings", what: "Bookings are stored per desk and day.",
    checks: ["WHEN Sam books desk 4 THEN the booking is still there after a reload"], blockedBy: ["T2"], files: ["src/store.ts"],
    milestone: 1, priority: "p0", size: 200, complexity: 3 },
  { id: "T2", title: "Booking form", what: "Sam picks a desk and a day and books it.",
    checks: ["WHEN Sam submits desk 4 for Tuesday THEN the form says it's booked"], blockedBy: ["T1"], files: ["src/form.ts"],
    milestone: 1, priority: "p0", size: 250, complexity: 3 },
  { id: "T3", title: "Office map", what: "A floor map shows where each desk is.",
    checks: ["WHEN Sam opens the map THEN desk 4 is marked by the window"], blockedBy: [], files: ["src/map.ts"],
    milestone: 1, priority: "p1", size: 150, complexity: 2 },
];

export const PLAN_TEXT = `${JSON.stringify({ context: { existing: [] }, tasks: TASKS, review: [] }, null, 2)}\n`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Hotdesk\n\nBook a desk for the days you come in. The plan for the first release is plan.json.\n",
    [PLAN]: PLAN_TEXT,
  });
  return { start };
}
