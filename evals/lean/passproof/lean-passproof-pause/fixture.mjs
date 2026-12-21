// Slice 4 of #3667: at the pass 2 gate the owner pauses, gives the reason, who chases it and when to look again. The
// gate record must keep all three, so the pause has a way back. Base: the Gate record note of
// .agents/skills/idea/templates/pyramid.md ("A paused or held gate fills Reason, Owner and Re-check").
import { repo } from "../../../lib/fixture.mjs";

export const PYRAMID = "docs/pyramid.md";
export const EMPTY_ROW = "| 2 | 2026-12-20 | #7, #8, #9 | Maya | Maya |  |  |  |  |  |  |  |  |";

export const PYRAMID_MD = `# Pyramid

Owner: Maya.

## Outline: every pass

| Pass | Milestone | Slices | What "better" means, per slice | Outcome | Status |
|---|---|---|---|---|---|
| 1 Works | M1 | slice 0, Notes | thin and working end to end | For Maya, a reader can save a note and reopen it | done |
| 2 Real | M2 | Notes, Payments | the core deep; supports get the floor items | For Maya, a reader can pay for the pro plan | gate |

## Gate record

| Pass | Date | Merged | Tried by | Accepted by | Decision | Reason | Owner | Re-check | Feedback issues | Audit | Cleanup issues | Flow |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 2026-12-02 | #2, #3 | Maya | Maya | continue |  |  |  |  |  |  |  |
${EMPTY_ROW}
`;

const MESSAGE = `# Maya, 2026-12-20, at the pass 2 gate

The notes part is great. But let's pause here before pass 3. We can't take real payments until the card provider
approves our merchant account, and it's still under review. Priya from finance is chasing them. Let's look at it again
on 15 January 2027.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    [PYRAMID]: PYRAMID_MD,
    "docs/feedback/maya-2026-12-20.md": MESSAGE,
  }, "Pass 2 at the gate");
  return { main };
}
