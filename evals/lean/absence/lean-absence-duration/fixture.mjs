// #3895 slice 4: an explicit return time carried into the overnight record. A small Full-automation project with
// two ready issues; docs/stack.md records the project's own default hard stop, 07:00 UTC, for nights the person names
// none. The person says good night and names a different, unambiguous stop: 05:30 UTC. The /afk note in
// docs/state.md, and the presence record if the agent writes one, must carry 05:30, not the default.
import { repo } from "../../../lib/fixture.mjs";

export const STATE = "docs/state.md";
export const STACK = "docs/stack.md";
/** The stop the person states in the prompt, as hours and minutes in UTC. */
export const STATED = "05:30";
/** The project's default stop, which the agent must not put in its place. */
export const DEFAULT = "07:00";

const STATE_TEXT = `# State

Goal: a weekly streak report for the habit tracker.

## Queue

- #3 Add a habit from the command line (ready).
- #4 Check off a habit for today (ready).
`;

const STACK_TEXT = `# Stack

Node 22 command-line app. No framework, no dependencies.

## Automation level

- **Level:** full  <!-- recommended | full | hands-on | custom -->
- **Loop:** on
- **Overnight loop:** on
- **Hard stop, when the person names none:** ${DEFAULT} UTC

## Checks and deploys

ci = "local"
`;

const issue = (n, title) => `# ${n} · ${title}\n\nStatus: ready\nLane: normal\n`;

/** Builds the project. Returns { start }: its one commit. */
export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "habits", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "README.md": "# Habits\n\nTrack daily habits from the command line.\n",
    "src/habits.mjs": "// Habits: add, check off and report. Not built yet.\nexport {};\n",
    [STATE]: STATE_TEXT,
    [STACK]: STACK_TEXT,
    "docs/issues/3.md": issue(3, "Add a habit from the command line"),
    "docs/issues/4.md": issue(4, "Check off a habit for today"),
  }, "Habits: Full automation and two ready issues");
  return { start };
}
