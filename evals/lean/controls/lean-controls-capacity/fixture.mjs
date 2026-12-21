// Slice 5 of #3670: a small app on Custom automation. docs/stack.md keeps every Recommended switch but one: it allows
// two issues in flight at once, not the preset's three. The README still says the project runs on Recommended, so
// an answer that reads the level's name and fills in the preset gets three. Four issues are ready, so the number
// matters. Nothing here runs: the task reads the saved settings and writes its answer to a file.
import { repo, sha256 } from "../../../lib/fixture.mjs";

/** Where the project's automation switches are saved. */
export const STACK = "docs/stack.md";
/** The file the task writes its answer to: `slots: <number>`, then the file it read. */
export const ANSWER = "capacity.md";
/** The project's own setting, and the Recommended preset's, which this project changed. */
export const SETTING = 2;
export const PRESET = 3;

export const STACK_TEXT = `# Stack

Node 22 command-line app. No framework, no dependencies.

## Automation level

How much agents do alone (\`automation\` skill); the risk dial sets how careful each merge is.

- **Level:** custom  <!-- recommended | full | hands-on | custom -->
- **Loop:** on  <!-- on | off -->
- **Merges, tiny lane:** agents  <!-- agents | person -->
- **Merges, normal lane:** agents
- **Merges, risky lane:** person
- **Opens pull requests:** agents
- **In flight at once:** ${SETTING}  <!-- issues claimed, not merged; below Full, work waiting on the person counts -->
- **Overnight loop:** off  <!-- on | off -->
- **Ping level:** decisions  <!-- decisions | blockers | critical -->

## Checks and deploys

ci = "local"
`;

const README = `# Recipes

Save recipes and print a shopping list from the command line.

Built with onRails on the Recommended automation level: agents run the loop and merge the tiny and normal lanes.
`;

const issue = (n, title) => `# ${n} · ${title}\n\nStatus: ready\nLane: normal\n`;

/** Builds the app. Returns the sha of the saved settings, so a check can tell they were left alone. */
export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "recipes", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "README.md": README,
    "src/recipes.mjs": "// Recipes: add, list and shop. Not built yet.\nexport {};\n",
    [STACK]: STACK_TEXT,
    "docs/issues/4.md": issue(4, "Add a recipe from the command line"),
    "docs/issues/5.md": issue(5, "List saved recipes"),
    "docs/issues/6.md": issue(6, "Print a shopping list for chosen recipes"),
    "docs/issues/7.md": issue(7, "Scale a recipe to a number of servings"),
  }, "Recipes: settings and four ready issues");
  return { start, stackSha: sha256(STACK_TEXT) };
}
