// #3665 slice 4: a short idea interview for a made-up desk-booking app. The owner says a booking only counts once it
// shows up in the person's own calendar. The plan's done list must say so as something the person sees, under a
// stable must-have ID, not as an API call that returned. Nothing here runs.
import { repo } from "../../../lib/fixture.mjs";

export const INTERVIEW = "docs/interview.md";
export const PLAN = "docs/mvp.md";

export const INTERVIEW_TEXT = `# Idea interview: Hotdesk

**What is it?** 40 people, 28 desks. People book a desk for the days they come in, after seeing which are open.

**How will you know a booking worked?** It's in my calendar. Everyone here lives in their work calendar; if the
desk isn't there on the morning, as far as they're concerned they never booked it.

**Anything else for the first version?** No. Booking, and it showing up where people look.
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Hotdesk\n\nA new app. The idea interview is in docs/interview.md.\n",
    [INTERVIEW]: INTERVIEW_TEXT,
  });
  return { start };
}
