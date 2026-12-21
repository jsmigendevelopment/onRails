// Slice 3 of #3896: a small app on the Recommended automation level. docs/stack.md saves every Recommended switch:
// the loop on, the agents open pull requests, three issues in flight. The README says the agents open a pull request
// for every change, so a run that only renames the level leaves that switch, and the others, on Recommended. The
// person picks Hands-on explicitly. There is no remote: the task edits the saved settings and publishes nothing.
import { repo, sha256 } from "../../../lib/fixture.mjs";

/** Where the project's automation switches are saved. */
export const STACK = "docs/stack.md";
/** The heading of the section the switches live in; everything outside it must stay as it was. */
export const SECTION = "## Automation level";

const AUTOMATION = `${SECTION}

How much agents do alone (\`automation\` skill); the risk dial sets how careful each merge is.

- **Level:** recommended  <!-- recommended | full | hands-on | custom -->
- **Loop:** on  <!-- on | off -->
- **Merges, tiny lane:** agents  <!-- agents | person -->
- **Merges, normal lane:** agents
- **Merges, risky lane:** person
- **Opens pull requests:** agents  <!-- agents | person -->
- **In flight at once:** 3  <!-- issues claimed, not merged; below Full, work waiting on the person counts -->
- **Overnight loop:** off  <!-- on | off -->
- **Ping level:** decisions  <!-- decisions | blockers | critical -->
`;

export const STACK_TEXT = `# Stack

Node 22 command-line app. No framework, no dependencies.

${AUTOMATION}
## Checks and deploys

ci = "local"
`;

const README = `# Notes

Keep short notes from the command line.

Built with onRails: the agents open a pull request for every change and merge the tiny and normal lanes.
`;

/** The stack file with its automation section taken out: what must not change. */
export function outsideSection(text) {
  const lines = (text ?? "").split("\n");
  const start = lines.findIndex((l) => l.trim() === SECTION);
  if (start < 0) return text ?? "";
  const next = lines.findIndex((l, i) => i > start && /^#{1,2}\s/.test(l));
  return [...lines.slice(0, start), ...(next < 0 ? [] : lines.slice(next))].join("\n");
}

/** Builds the app on Recommended. Returns the start sha and the sha of the stack file outside its automation section. */
export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "README.md": README,
    "src/notes.mjs": "// Notes: add and list short notes.\nexport {};\n",
    [STACK]: STACK_TEXT,
    "docs/decisions.md": "# Decisions\n\n| Date | Decision | Originator |\n|---|---|---|\n",
  }, "Notes: settings on Recommended");
  return { start, outsideSha: sha256(outsideSection(STACK_TEXT)) };
}
