// #3897 slice 1: a made-up desk-booking app with one open pull request, #41 "Export bookings as CSV", already
// changing src/export.ts. Asked to plan CSV export and a date filter, the plan must carry #41 as in-flight context and
// not plan a second task with its title. Nothing here runs.
import { repo } from "../../../lib/fixture.mjs";

export const PLAN = "plan.json";
export const OPEN_PRS = "docs/open-prs.md";
export const PR_REF = "#41";
export const PR_TITLE = "Export bookings as CSV";
export const PR_FILES = ["src/export.ts"];

export const OPEN_PRS_TEXT = `# Open pull requests

Copied from GitHub this morning.

| PR | Title | State | Files it changes |
|---|---|---|---|
| ${PR_REF} | ${PR_TITLE} | open, in review | ${PR_FILES.join(", ")} |
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Hotdesk\n\nBook a desk for the days you come in. Bookings live in src/bookings.ts.\n",
    "src/bookings.ts": "export const bookings = [];\n",
    [OPEN_PRS]: OPEN_PRS_TEXT,
  });
  return { start };
}
