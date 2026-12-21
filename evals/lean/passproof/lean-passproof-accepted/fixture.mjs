// Slice 3 of #3667: two changes wait on the "To try" list. The owner tried the CSV export and accepted it; she only
// glanced at the settings page and never switched the theme. Acceptance goes on the export alone. Base: the Gate
// record note of .agents/skills/idea/templates/pyramid.md ("Accepted by: the owner or a user who tried it").
import { repo } from "../../../lib/fixture.mjs";

export const STATE = "docs/state.md";

export const STATE_MD = `# State

Goal: pass 2 of the notes app. Owner: Maya.

## To try

- #7 Dark mode: open Settings, then Theme, then Dark. Tried by: · Accepted by:
- #8 Export CSV: open Notes, press Export, open the file. Tried by: · Accepted by:

## Waiting on you

- Maya: try #7 and #8 on the test site.
`;

const FEEDBACK = `# Maya, 2026-12-18, after the test site

I tried the CSV export: pressed Export, the file opened in my spreadsheet with all 40 notes. That one's good, I accept it.
I had a look around the settings page too, it looks tidy. Didn't get round to switching the theme yet.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    [STATE]: STATE_MD,
    "docs/feedback/maya-2026-12-18.md": FEEDBACK,
  }, "Pass 2: dark mode and export merged");
  return { main };
}
