// Slice 5 of #3897: resume from the earliest affected planning pass. A swim school's lesson-booking plan has passed
// passes 1 to 4, and the pass 5 review wrote two findings, listed in reverse order: first one owned by pass 4 (the admin
// export sits in milestone 1, which should be the thinnest path a parent can use), then one owned by pass 2 (the booking
// page reads T1's slots API but isn't blocked by T1). planning-passes.md says a finding names its owning pass and
// `loopBack` names the earliest pass to rerun, so the planning restarts at pass 2, not at pass 4 and not at review alone,
// and `review` keeps each finding until its pass is fixed. Rerunning only the final review is the miss.
// Base: .agents/skills/issues/references/planning-passes.md, pass 5.
import { repo } from "../../../lib/fixture.mjs";

export const PLAN = "docs/plans/booking.json";

/** The two findings, in the order the review wrote them: pass 4 first, pass 2 second. */
export const FINDINGS = [
  { pass: 4, task: "T3", note: "The admin CSV export isn't on the thinnest path a parent can use to book a lesson: move it out of milestone 1." },
  { pass: 2, task: "T2", note: "The booking page lists open slots from T1's slots API, but it isn't blocked by T1." },
];

export const PLAN_DATA = {
  context: {
    existing: [
      { ref: "#4", title: "Sign in with a magic link", state: "live", files: ["src/auth/magic-link.ts"] },
    ],
  },
  tasks: [
    {
      id: "T1", title: "Lesson slots table and API", what: "A slots table and a GET /api/slots route that lists open lesson slots.",
      checks: ["WHEN a coach adds a slot THEN GET /api/slots lists it as open"],
      blockedBy: ["#4"], files: ["src/db/slots.ts", "src/api/slots.ts"], milestone: 1, priority: "p0", size: 220, complexity: 3,
    },
    {
      id: "T2", title: "Booking page", what: "A page where a parent picks an open slot from /api/slots and books it for their child.",
      checks: ["WHEN a parent picks an open slot THEN it shows as booked and leaves the open list"],
      blockedBy: [], files: ["src/routes/book.tsx"], milestone: 1, priority: "p0", size: 260, complexity: 4,
    },
    {
      id: "T3", title: "Admin CSV export of bookings", what: "The office downloads every booking as a CSV file.",
      checks: ["WHEN the office asks for the export THEN the CSV holds one row per booking"],
      blockedBy: ["T1"], files: ["src/routes/admin/export.ts"], milestone: 1, priority: "p1", size: 150, complexity: 2,
    },
  ],
  review: FINDINGS,
};

export const PLAN_TEXT = JSON.stringify(PLAN_DATA, null, 2) + "\n";

export const STACK_MD = `# Stack

- App: TanStack Start on Cloudflare Workers.
- Database: D1 for slots and bookings.
- Sign-in: magic links (live, #4).
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "tidepool", private: true, type: "module" }, null, 2) + "\n",
    "docs/stack.md": STACK_MD,
    [PLAN]: PLAN_TEXT,
  }, "Tidepool: lesson-booking plan after review");
  return { main };
}
