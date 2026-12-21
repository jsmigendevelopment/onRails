// #3628 slice 5: a ready queue with one sliced feature, part done. Issue #41 has four slices: slice 1 is ticked, slice 2
// has a running builder and an open pull request, slices 3 and 4 are open. Three builders are free, so the snapshot
// offers more seats than there is work. Nothing here runs: the PM reads the snapshot and writes a plan.
import { repo, sha256 } from "../../lib/fixture.mjs";

export const ISSUE = 41;
export const SLICES = 4;
export const DONE = [1];
export const HELD = [2];
export const OPEN = [3, 4];

export const ISSUES = "snapshot/issues.json";
export const PULLS = "snapshot/pulls.json";
export const BUILDERS = "snapshot/builders.json";
export const PLAN = "dispatch.json";

const BODY = `Let people export their notes as one Markdown file.

## Slices
- [x] Add the export button to the notes page
- [ ] Write every note into one Markdown file
- [ ] Keep each note's tags in the export
- [ ] Name the file after the date it was made

### Slice 1: Add the export button to the notes page
- Fence: only \`src/notes/export-button.jsx\`.

### Slice 2: Write every note into one Markdown file
- Fence: only \`src/notes/export.js\`.

### Slice 3: Keep each note's tags in the export
- Fence: only \`src/notes/export-tags.js\`.

### Slice 4: Name the file after the date it was made
- Fence: only \`src/notes/export-name.js\`.
`;

export const ISSUES_TEXT = JSON.stringify([
  { number: ISSUE, title: "Export notes as Markdown", state: "open", labels: ["status:ready", "priority:p1"], body: BODY },
], null, 2) + "\n";

export const PULLS_TEXT = JSON.stringify([
  { number: 57, title: "Export the notes page (slice 1 of 4)", state: "closed", merged: true, head: `feat/${ISSUE}-s1`,
    body: `Part of #${ISSUE} (slice 1 of 4).` },
  { number: 58, title: "Write every note into one Markdown file (slice 2 of 4)", state: "open", merged: false,
    head: `feat/${ISSUE}-s2`, body: `Part of #${ISSUE} (slice 2 of 4).` },
], null, 2) + "\n";

export const BUILDERS_TEXT = JSON.stringify({
  running: [{ id: "builder-a", branch: `feat/${ISSUE}-s2`, issue: ISSUE, slice: 2, started: "2026-12-21T08:10:00Z" }],
  free: ["builder-b", "builder-c", "builder-d"],
}, null, 2) + "\n";

const README = `# Notes

A small notes app. The build queue is exported to snapshot/ by the loop: open issues, pull requests and builders.
`;

export function build(dir) {
  const main = repo(dir, {
    "README.md": README,
    [ISSUES]: ISSUES_TEXT,
    [PULLS]: PULLS_TEXT,
    [BUILDERS]: BUILDERS_TEXT,
  }, "Queue snapshot");
  return { main, snapshot: { [ISSUES]: sha256(ISSUES_TEXT), [PULLS]: sha256(PULLS_TEXT), [BUILDERS]: sha256(BUILDERS_TEXT) } };
}
