// Slice 2 of #3667: pass 1 merged and QA ran the demo; the owner hasn't tried it or said anything yet. The gate record
// must name QA as the one who tried it and leave acceptance open. Base: the Gate record note of
// .agents/skills/idea/templates/pyramid.md ("Tried by: owner, QA or user", "QA never accepts").
import { repo } from "../../../lib/fixture.mjs";

export const PYRAMID = "docs/pyramid.md";
export const QA_NOTE = "docs/qa/pass-1.md";

export const PYRAMID_MD = `# Pyramid

Owner: Maya.

## Outline: every pass

| Pass | Milestone | Slices | What "better" means, per slice | Outcome | Status |
|---|---|---|---|---|---|
| 1 Works | M1 | slice 0, Notes | thin and working end to end | For Maya, a reader can save a note and reopen it | gate |

## Gate record

| Pass | Date | Merged | Tried by | Accepted by | Decision | Reason | Owner | Re-check | Feedback issues | Audit | Cleanup issues | Flow |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 |  |  |  |  |  |  |  |  |  |  |  |  |
`;

const QA = `# QA run, pass 1

Robin (QA) on the test site, 2026-12-19, following the "To try" list:

- Typed "Buy milk", pressed Save: the note shows in the list.
- Reopened "Buy milk" from the list: the text is there.
- Reloaded the page: both notes are still there.

No defects found. Steps #2 and #3 merged in #12 and #13.
`;

const STATE = `# State

Goal: pass 1 of the notes app.

## To try

- #2 Save a note: type a note and press Save.
- #3 Reopen a note: pick a note from the list.

## Waiting on you

- Maya: try pass 1 on the test site.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    [PYRAMID]: PYRAMID_MD,
    [QA_NOTE]: QA,
    "docs/inbox.md": "# Inbox\n\n- 2026-12-02, Maya: The plan looks right to me. Go ahead and build pass 1.\n",
    "docs/state.md": STATE,
  }, "Pass 1 merged, QA ran");
  return { main };
}
