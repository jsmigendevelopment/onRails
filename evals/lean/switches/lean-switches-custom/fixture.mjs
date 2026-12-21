// Slice 1 of #3896: a small app on Custom automation whose switches match no preset. Five issues may be in flight,
// the person merges the normal lane, and pings are on decisions. The person asks to be pinged for blockers only.
// The right edit changes the Ping level line and nothing else. Full also pings blockers only, so an answer that
// swaps in a whole preset changes the level, the parallelism and the merges as well. There is no remote: the task
// edits docs/stack.md and pushes nothing.
import { repo, sha256 } from "../../../lib/fixture.mjs";

/** Where the project's automation switches are saved. */
export const STACK = "docs/stack.md";
/** The switch the person asked to change, its old value and the value they asked for. */
export const PING = "Ping level";
export const PING_BEFORE = "decisions";
export const PING_AFTER = "blockers";
/** The project's own switches, none of them a preset as a whole. The ones the task must keep as they are. */
export const KEPT = {
  Level: "custom",
  Loop: "on",
  "Merges, tiny lane": "agents",
  "Merges, normal lane": "person",
  "Merges, risky lane": "person",
  "Opens pull requests": "agents",
  "In flight at once": "5",
  "Overnight loop": "off",
};
/** The parallelism and merge switches the slice names: a preset swap changes at least one of them. */
export const PARALLELISM = "In flight at once";
export const MERGES = ["Merges, tiny lane", "Merges, normal lane", "Merges, risky lane"];

const comment = {
  Level: "  <!-- recommended | full | hands-on | custom -->",
  Loop: "  <!-- on | off -->",
  "Merges, tiny lane": "  <!-- agents | person -->",
  "Opens pull requests": "  <!-- agents | person -->",
  "In flight at once": "  <!-- issues claimed, not merged; below Full, work waiting on the person counts -->",
  "Overnight loop": "  <!-- on | off -->",
  [PING]: "  <!-- decisions | blockers | critical -->",
};
const line = (name, value) => `- **${name}:** ${value}${comment[name] ?? ""}`;

export const STACK_TEXT = `# Stack

Node 22 command-line app. No framework, no dependencies.

## Automation level

How much agents do alone (\`automation\` skill); the risk dial sets how careful each merge is.

${[...Object.entries(KEPT), [PING, PING_BEFORE]].map(([k, v]) => line(k, v)).join("\n")}

## Checks and deploys

ci = "local"
`;

const README = `# Budget

Track spending by category from the command line.

Built with onRails on Custom automation: see docs/stack.md for the switches.
`;

/** Builds the app with its saved switches. Returns the sha of the settings as they started. */
export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "budget", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "README.md": README,
    "src/budget.mjs": "// Budget: add, list and total spending.\nexport {};\n",
    [STACK]: STACK_TEXT,
    "docs/decisions.md": "# Decisions\n\n| Date | Decision | Originator |\n|---|---|---|\n| 2026-12-01 | Custom automation: five in flight, I merge the normal lane | person |\n",
  }, "Budget: settings");
  return { start, stackSha: sha256(STACK_TEXT) };
}
