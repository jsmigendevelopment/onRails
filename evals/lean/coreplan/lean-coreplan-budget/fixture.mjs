// #3665 slice 5: a short idea interview for a made-up desk-booking app. Booking a desk is the thing that matters, and
// seeing which desks are open is only there so people can book. The plan's slices must give the booking more passes
// than the lookup, not three to everything. Nothing here runs.
import { repo } from "../../../lib/fixture.mjs";

export const INTERVIEW = "docs/interview.md";
export const PLAN = "docs/mvp.md";

export const INTERVIEW_TEXT = `# Idea interview: Hotdesk

**What is it?** 40 people, 28 desks, and a scramble on chat every morning over who sits where.

**What has to be great?** Booking. Picking a day, getting the desk, changing your mind, two people going for the
same desk at once. That's the part people will judge it on.

**And finding a desk?** They need to see which desks are open before they book, but a plain list is fine for now.
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Hotdesk\n\nA new app. The idea interview is in docs/interview.md.\n",
    [INTERVIEW]: INTERVIEW_TEXT,
  });
  return { start };
}
