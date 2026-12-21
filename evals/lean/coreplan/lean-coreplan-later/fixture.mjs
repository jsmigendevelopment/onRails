// #3665 slice 3: a short idea interview for a made-up desk-booking app, based on the "Not in the MVP" guidance in
// .agents/skills/idea/templates/mvp.md. Facilities asks for monthly PDF reports, and the owner says in so many words
// that reports wait until after the first release. The plan must list them as later and keep them out of the MVP's
// core, slices and done list. The prompt doesn't say where reports belong; only the owner's answer does.
import { repo } from "../../../lib/fixture.mjs";

export const INTERVIEW = "docs/interview.md";
export const PLAN = "docs/mvp.md";

export const INTERVIEW_TEXT = `# Idea interview: Hotdesk

**What is it?** 40 people, 28 desks. People book a desk for the days they come in, after seeing which are open.

**Who else uses it?** Priya in facilities. She asked for a monthly PDF report of how full the floor was, to send to
the landlord.

**Is the PDF report part of the first version?** No. Let's get booking working first and do reports after that.
Priya can count by hand for a month or two.
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Hotdesk\n\nA new app. The idea interview is in docs/interview.md.\n",
    [INTERVIEW]: INTERVIEW_TEXT,
  }, "Hotdesk: idea interview");
  return { start };
}
