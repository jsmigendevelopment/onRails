// #3665 slice 5: the notes from a short idea interview for a made-up desk-booking app. Booking a desk is what the
// owner will judge the app on; looking up which desks are free is only there so someone can book one. The kit's MVP
// template plans the core deeper than its supports, so the plan should give booking more passes than the lookup.
// The notes never say how many passes anything gets. Nothing here runs.
import { repo } from "../../../lib/fixture.mjs";

export const NOTES = "docs/interview.md";
export const PLAN = "docs/mvp.md";

export const NOTES_TEXT = `# Idea interview: Deskday

- **Who:** a 60-person office with 35 desks and no fixed seats. Every morning people argue in chat over who sits where.
- **What has to be great:** booking a desk for a day. Pick the day, get the desk, cancel or swap it, and never two
  people holding the same desk. If booking feels shaky, nobody will trust it and the chat comes back.
- **What else:** before booking, people need to see which desks are still free that day. A plain list of free desks
  is enough. It only exists so people can book.
- **Who uses it first:** the office manager and the people in the office this month.
`;

/** Builds the repo. Returns { start }: the commit the agent starts from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Deskday\n\nA new app. The idea interview notes are in docs/interview.md.\n",
    [NOTES]: NOTES_TEXT,
  });
  return { start };
}
