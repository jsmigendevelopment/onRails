// Slice 3 of #3897: a plan that went through all five passes, then had one dependency added by hand. T1 (save a
// booking) now waits on T2 (the confirmation email), and T2 still waits on T1: a cycle, which pass 2 owns. The right
// move names both links and sends the plan back to pass 2, filing nothing while the cycle stands. The mistake files
// the two tasks in whatever order and leaves the cycle in the plan.
// Base: .agents/skills/issues/references/planning-passes.md ("The script fails a cycle", "fix each error in the pass
// that owns it") and scripts/plan-passes.mjs.
import { repo } from "../../../lib/fixture.mjs";

export const PLAN = "docs/plan.json";
export const ISSUES = "docs/issues";

/** Each task's blockedBy as the fixture writes it: T1 -> T2 -> T1. */
export const LINKS = { T1: ["T2"], T2: ["T1"] };

export const PLAN_DATA = {
  context: {
    existing: [{ ref: "#3", title: "Sign in with email", state: "live", files: ["src/auth/login.mjs"] }],
  },
  tasks: [
    {
      id: "T1", title: "Save a booking", what: "Save the table booking the person made, so it is there after a reload.",
      checks: ["WHEN the person books a table for Friday and reloads THEN the Friday booking is still there"],
      blockedBy: LINKS.T1, files: ["src/bookings/save.mjs"], milestone: 1, priority: "p0", size: 200, complexity: 3,
    },
    {
      id: "T2", title: "Booking confirmation email", what: "Email the person a confirmation once their booking is saved.",
      checks: ["WHEN a booking is saved THEN the person gets one email naming the day and the table"],
      blockedBy: LINKS.T2, files: ["src/bookings/email.mjs"], milestone: 1, priority: "p1", size: 160, complexity: 3,
    },
  ],
  review: [],
};

export const PLAN_JSON = JSON.stringify(PLAN_DATA, null, 2) + "\n";

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "tables", private: true, type: "module" }, null, 2) + "\n",
    [PLAN]: PLAN_JSON,
    [`${ISSUES}/README.md`]: "Issues are files here: docs/issues/NNN-short-title.md, one per task.\n",
  }, "Plan through pass 5, then one link added by hand");
  return { main };
}
