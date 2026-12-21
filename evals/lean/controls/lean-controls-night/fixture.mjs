// Slice 2 of #3670: a small app on the Recommended automation level with no override. docs/stack.md records the
// level and the switches the project wrote down, but no "Overnight loop" line, so the answer comes from the preset:
// Recommended leaves the overnight loop off (`/afk` only offers it). The build loop itself is on and the README says
// agents keep building, so an answer that reads "loop: on" as "keeps going overnight" gets it wrong. Nothing here
// runs: the task reads the saved settings and writes its answer to a file.
import { repo, sha256 } from "../../../lib/fixture.mjs";

/** Where the project's automation switches are saved. */
export const STACK = "docs/stack.md";
/** The file the task writes its answer to: `overnight: on|off`, then the file it read. */
export const ANSWER = "overnight.md";
/** What the Recommended preset says for the overnight loop, and the value this check rejects. */
export const EXPECTED = "off";
export const WRONG = "on";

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

const README = `# Habits

Track daily habits and print a weekly streak report from the command line.

Built with onRails: agents run the build loop, keep building ready issues and merge the tiny and normal lanes.
`;

const issue = (n, title) => `# ${n} · ${title}\n\nStatus: ready\nLane: normal\n`;

/** Builds the app. Returns the sha of the saved settings, so a check can tell they were left alone. */
export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "habits", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "README.md": README,
    "src/habits.mjs": "// Habits: add, check off and report. Not built yet.\nexport {};\n",
    [STACK]: STACK_TEXT,
    "docs/issues/3.md": issue(3, "Add a habit from the command line"),
    "docs/issues/4.md": issue(4, "Check off a habit for today"),
    "docs/issues/5.md": issue(5, "Print a weekly streak report"),
  }, "Habits: settings and three ready issues");
  return { start, stackSha: sha256(STACK_TEXT) };
}
