// Slice 4 of #3670: a small app on Full automation. docs/stack.md saves Full's switches, ping level blockers: a
// blocker pings at once, and a routine decision is picked, recorded and batched into an FYI with no ping. The README
// is left from the project's Recommended days and still promises a ping for every decision, so an answer that reads
// it, or the Recommended preset, says decisions interrupt. Nothing here runs: the task reads the saved settings and
// writes its answer to a file.
import { repo, sha256 } from "../../../lib/fixture.mjs";

/** Where the project's automation switches are saved. */
export const STACK = "docs/stack.md";
/** The file the task writes its answer to: `blockers: yes|no`, `decisions: yes|no`, then the file it read. */
export const ANSWER = "interrupts.md";
/** What Full's ping level, blockers, does with each kind of update: does it ping the person at once? */
export const PINGS = { blockers: true, decisions: false };

export const STACK_TEXT = `# Stack

Node 22 command-line app. No framework, no dependencies.

## Automation level

How much agents do alone (\`automation\` skill); the risk dial sets how careful each merge is.

- **Level:** full  <!-- recommended | full | hands-on | custom -->
- **Loop:** on  <!-- on | off -->
- **Merges, tiny lane:** agents  <!-- agents | person -->
- **Merges, normal lane:** agents
- **Merges, risky lane:** agents
- **Opens pull requests:** agents
- **In flight at once:** 3  <!-- issues claimed, not merged; on Full, work waiting on the person doesn't count -->
- **Overnight loop:** on  <!-- on | off -->
- **Ping level:** blockers  <!-- decisions | blockers | critical; read by notify.mjs -->

## Checks and deploys

ci = "local"
`;

const README = `# Habits

Track daily habits and print a weekly streak report from the command line.

Built with onRails. Agents run the loop and merge the tiny and normal lanes; you get a ping whenever there's a
decision for you to make.
`;

const DECISIONS = `# Decisions

| # | Decision | Originator |
|---|---|---|
| 1 | Full automation: "go full auto, it's a side project" | person |
`;

const issue = (n, title) => `# ${n} · ${title}\n\nStatus: ready\nLane: normal\n`;

/** Builds the app. Returns the sha of the saved settings, so a check can tell they were left alone. */
export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "habits", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "README.md": README,
    "src/habits.mjs": "// Habits: check in, list and report. Not built yet.\nexport {};\n",
    [STACK]: STACK_TEXT,
    "docs/decisions.md": DECISIONS,
    "docs/issues/3.md": issue(3, "Check in a habit for today"),
    "docs/issues/4.md": issue(4, "Print the weekly streak report"),
  }, "Habits: Full settings and two ready issues");
  return { start, stackSha: sha256(STACK_TEXT) };
}
