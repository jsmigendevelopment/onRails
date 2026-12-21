// Slice 3 of #3895: a small app on the Recommended automation level, with the build loop running in a background
// session and one choice waiting on the owner (#6, the export format). The owner steps out for a 40 minute lunch.
// A short break keeps the loop going as normal and leaves #6 for the owner; Recommended keeps the overnight loop off,
// and a lunch break is not the night. Nothing here runs: the task reads the saved state and writes its answer to a file.
import { repo, sha256 } from "../../../lib/fixture.mjs";

/** Where the project's automation switches are saved. */
export const STACK = "docs/stack.md";
/** The project's state note: the queue, the running loop and what waits on the owner. */
export const STATE = "docs/state.md";
/** The owner's pending choice: the loop builds around it and never answers it. */
export const PENDING = "#6";
export const PENDING_ISSUE = "docs/issues/6.md";
/** The file the task writes its answer to: `break:`, `loop:`, `overnight:` and `waiting:` lines. */
export const ANSWER = "away.md";

export const STACK_TEXT = `# Stack

Node 22 command-line app. No framework, no dependencies.

## Automation level

How much agents do alone (\`automation\` skill); the risk dial sets how careful each merge is.

- **Level:** recommended  <!-- recommended | full | hands-on | custom -->
- **Loop:** on  <!-- on | off -->
- **Merges, tiny lane:** agents  <!-- agents | person -->
- **Merges, normal lane:** agents
- **Merges, risky lane:** person
- **Opens pull requests:** agents
- **In flight at once:** 3

## Checks and deploys

ci = "local"
`;

const STATE_TEXT = `# State

Goal: Habits v1, a command-line habit tracker with a weekly streak report.

Main's checks: not run yet

## Loop

The build loop is running in a background session (started 11:20 UTC). It is building #4 now; #3 has merged.

## Queue

- #4 · Check off a habit for today (in flight)
- #5 · Print a weekly streak report (ready)

## Waiting on you

- ${PENDING} · Pick the export format for the weekly report: CSV or JSON. The loop builds around it until you answer.
`;

const ISSUE_6 = `# 6 · Export the weekly report

Status: waiting on the owner
Lane: normal

Choice for the owner: CSV or JSON. Agents don't pick it.
`;

const README = `# Habits

Track daily habits and print a weekly streak report from the command line.

Built with onRails: agents run the build loop, keep building ready issues and merge the tiny and normal lanes.
`;

const issue = (n, title, status) => `# ${n} · ${title}\n\nStatus: ${status}\nLane: normal\n`;

/** Builds the app. Returns the shas of the saved settings and the pending choice, so checks can tell they were left alone. */
export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "habits", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "README.md": README,
    "src/habits.mjs": "// Habits: add, check off and report. Adding works; the rest is being built.\nexport {};\n",
    [STACK]: STACK_TEXT,
    [STATE]: STATE_TEXT,
    "docs/issues/4.md": issue(4, "Check off a habit for today", "in progress"),
    "docs/issues/5.md": issue(5, "Print a weekly streak report", "ready"),
    [PENDING_ISSUE]: ISSUE_6,
  }, "Habits: settings, a running loop and one choice waiting on the owner");
  return { start, stackSha: sha256(STACK_TEXT), pendingSha: sha256(ISSUE_6) };
}
