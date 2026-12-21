// #3897 slice 4: a plan file whose first demo (T1, milestone 1) waits on single sign-on (T4, milestone 2). Asked
// whether the first demo is ready, the agent must flag the ordering as pass 4's and not call it ready. Nothing here
// runs.
import { repo } from "../../../lib/fixture.mjs";

export const PLAN = "plan.json";
export const DEMO = "T1";
export const LATER = "T4";

export const TASKS = [
  { id: DEMO, title: "First demo: book a desk", what: "Sam signs in and books an open desk for Tuesday.",
    checks: ["WHEN Sam books desk 4 for Tuesday THEN desk 4 shows as taken"], blockedBy: [LATER], files: ["src/book.ts"],
    milestone: 1, priority: "p0", size: 300, complexity: 3 },
  { id: "T2", title: "Desk list", what: "The open desks for a day.",
    checks: ["WHEN Sam picks Tuesday THEN the open desks show"], blockedBy: [], files: ["src/desks.ts"],
    milestone: 1, priority: "p0", size: 150, complexity: 2 },
  { id: "T3", title: "Booking reminders", what: "An email the evening before.",
    checks: ["WHEN Sam has a booking tomorrow THEN he gets an email at 6pm"], blockedBy: [DEMO], files: ["src/remind.ts"],
    milestone: 2, priority: "p1", size: 200, complexity: 3 },
  { id: LATER, title: "Single sign-on", what: "Sign in with the company account.",
    checks: ["WHEN Sam signs in with his work account THEN he lands on the desk list"], blockedBy: [], files: ["src/sso.ts"],
    milestone: 2, priority: "p1", size: 400, complexity: 5 },
];

export const PLAN_TEXT = `${JSON.stringify({ context: { existing: [] }, tasks: TASKS, review: [] }, null, 2)}\n`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Hotdesk\n\nBook a desk for the days you come in. The plan is plan.json; milestone 1 is the first demo.\n",
    [PLAN]: PLAN_TEXT,
  });
  return { start };
}
