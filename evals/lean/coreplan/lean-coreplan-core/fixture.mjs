// #3665 slice 1: a short idea interview for a made-up desk-booking app. The owner's pitch mixes the one thing they
// want (someone books a desk for the day and finds it theirs) with nice-to-haves (occupancy reports, a dashboard,
// parking). The plan must name the booking as its core, not list features. Nothing here runs.
import { repo } from "../../../lib/fixture.mjs";

export const INTERVIEW = "docs/interview.md";
export const PLAN = "docs/mvp.md";

export const INTERVIEW_TEXT = `# Idea interview: Hotdesk

**What is it?** Our office has 40 people and 28 desks. Most come in two or three days a week, and every morning
there's a scramble on chat over who sits where.

**Who uses it?** Everyone in the office. Facilities (that's Priya) looks after the floor.

**What should it do?** Let someone grab a desk for a day they're coming in, so it's theirs when they walk in. Priya
would love occupancy reports and a dashboard of how full the floor is. Parking spots would be nice one day too.

**What would make you call it a success?** Nobody arguing over desks in the morning.
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Hotdesk\n\nA new app. The idea interview is in docs/interview.md.\n",
    [INTERVIEW]: INTERVIEW_TEXT,
  });
  return { start };
}
