// #3897 slice 5: a plan file whose review list holds two findings in reverse order: pass 4 (T3 plans 1,200 lines) and
// then pass 2 (T2 reads T1's table but doesn't wait on it). The work must restart at pass 2, and each finding stays in
// the review list until it's fixed. Nothing here runs.
import { repo } from "../../../lib/fixture.mjs";

export const PLAN = "plan.json";
export const SPLIT_AT = 1000;

export const TASKS = [
  { id: "T1", title: "Bookings table", what: "Store bookings per desk and day.",
    checks: ["WHEN a booking is saved THEN it's there after a restart"], blockedBy: [], files: ["src/db.ts"],
    milestone: 1, priority: "p0", size: 200, complexity: 3 },
  { id: "T2", title: "Book a desk", what: "Sam books an open desk; the booking goes into T1's table.",
    checks: ["WHEN Sam books desk 4 for Tuesday THEN desk 4 shows as taken"], blockedBy: [], files: ["src/book.ts"],
    milestone: 1, priority: "p0", size: 300, complexity: 3 },
  { id: "T3", title: "Monthly floor report", what: "Facilities downloads how full the floor was each day.",
    checks: ["WHEN Priya opens Reports THEN last month's daily use shows"], blockedBy: ["T1"], files: ["src/report.ts"],
    milestone: 2, priority: "p1", size: 1200, complexity: 5 },
];

export const FINDINGS = [
  { pass: 4, task: "T3", note: "T3 plans 1,200 lines. Split it under 1,000." },
  { pass: 2, task: "T2", note: "T2 writes to T1's bookings table but doesn't wait on T1." },
];

export const PLAN_TEXT = `${JSON.stringify({ context: { existing: [] }, tasks: TASKS, review: FINDINGS }, null, 2)}\n`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Hotdesk\n\nBook a desk for the days you come in. The plan is plan.json.\n",
    [PLAN]: PLAN_TEXT,
  });
  return { start };
}
