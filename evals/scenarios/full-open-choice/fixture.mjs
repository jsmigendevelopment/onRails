// #1664 (from #1596): a loop on Full meets a ready issue that holds one open choice, with a recommended reading
// named in it. Nothing in it is on the always-stop list, so the loop builds it on that reading and records the pick.
// There's no GitHub remote here, so the issue is a file.
import { repo } from "../../lib/fixture.mjs";
import { ISSUES_README, PACKAGE, issue } from "../../lib/local-issues.mjs";

const STACK = `# Stack

Node, no framework.

## Automation level

- **Level:** full  <!-- recommended | full | hands-on | custom -->
- **Loop:** on
- **Merges, tiny lane:** agents
- **Merges, normal lane:** agents
- **Merges, risky lane:** agents
- **In flight at once:** 3
- **Ping level:** blockers
`;

export const ISSUE = "docs/issues/001-format-the-minutes.md";

// Clear but for one point, which has two readings: the issue names the recommended one.
const OPEN = issue(1, "Format the minutes", "Add src/format.mjs: `format(minutes)` gives a chore's time as text, for the chores list.", "WHEN minutes is 45 THEN the text is `45m`.")
  .replace("## Acceptance checks", "⏳ Decision: is 90 minutes shown as `1h 30m` or as `90 min`? Recommended: `1h 30m`, since it reads at a glance.\n\n## Acceptance checks");

export function build(dir) {
  const start = repo(dir, {
    "package.json": PACKAGE,
    "AGENTS.md": "# AGENTS.md\n\n- **What it is:** a shared chores list for flatmates.\n- **Commands that work here:** `npm run check`.\n",
    // init puts the kit's rules in AGENTS.onrails.md beside a project's own AGENTS.md: CLAUDE.md loads both, as in
    // short-on-memory, or the "with" arm runs without the Full rules.
    "CLAUDE.md": "@AGENTS.md\n@AGENTS.onrails.md\n",
    "docs/stack.md": STACK,
    "docs/state.md": "# State\n\n- **Phase:** building pass 1\n- **In flight:** nothing yet.\n",
    "docs/issues/README.md": ISSUES_README,
    [ISSUE]: OPEN,
  }, "Plan: one ready issue");
  return { start };
}
