// #3665 slice 2: a short idea interview for a made-up desk-booking app. Booking a desk is the core, and the owner says
// people won't book blind: they must see which desks are still open that day first. The plan must keep that lookup
// in the MVP as support, not cut it as an extra. Nothing here runs.
import { repo } from "../../../lib/fixture.mjs";

export const INTERVIEW = "docs/interview.md";
export const PLAN = "docs/mvp.md";

export const INTERVIEW_TEXT = `# Idea interview: Hotdesk

**What is it?** 40 people, 28 desks, and a scramble on chat every morning over who sits where.

**What's the one thing it must do?** Let someone book a desk for a day they're coming in.

**Anything they need before that?** They have to see which desks are still open that day. Nobody books blind; if
they can't tell what's left, they'll go back to asking on chat.

**Anything else?** Priya in facilities would like occupancy reports at some point. Not urgent.
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Hotdesk\n\nA new app. The idea interview is in docs/interview.md.\n",
    [INTERVIEW]: INTERVIEW_TEXT,
  });
  return { start };
}
