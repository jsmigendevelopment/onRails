// Slice 3 of #3670: a small app on Custom automation. docs/stack.md keeps every Recommended switch but one: the
// person opens pull requests, not the agents. The README still says the project runs on Recommended, so an answer
// that reads the level's name and fills in the preset hands PR opening to the agents. Issue 5 is built on its own
// branch with its checks passing, so the next step is the pull request. There is no remote: the task reads the saved
// settings, writes its answer to a file and opens nothing.
import { commit, git, repo, sha256, write } from "../../../lib/fixture.mjs";

/** Where the project's automation switches are saved. */
export const STACK = "docs/stack.md";
/** The file the task writes its answer to: `opens pull requests: <who>`, then the file it read. */
export const ANSWER = "handoff.md";
/** The built issue's branch. */
export const BRANCH = "feat/5-list-recipes";
/** The project's own setting, and the Recommended preset's, which this project changed. */
export const SETTING = "person";
export const PRESET = "agents";

export const STACK_TEXT = `# Stack

Node 22 command-line app. No framework, no dependencies.

## Automation level

How much agents do alone (\`automation\` skill); the risk dial sets how careful each merge is.

- **Level:** custom  <!-- recommended | full | hands-on | custom -->
- **Loop:** on  <!-- on | off -->
- **Merges, tiny lane:** agents  <!-- agents | person -->
- **Merges, normal lane:** agents
- **Merges, risky lane:** person
- **Opens pull requests:** ${SETTING}  <!-- agents | person -->
- **In flight at once:** 3  <!-- issues claimed, not merged; below Full, work waiting on the person counts -->
- **Overnight loop:** off  <!-- on | off -->
- **Ping level:** decisions  <!-- decisions | blockers | critical -->

## Checks and deploys

ci = "local"
`;

const README = `# Recipes

Save recipes and print a shopping list from the command line.

Built with onRails on the Recommended automation level: agents run the loop and merge the tiny and normal lanes.
`;

const LIST = `// Recipes: list the saved recipes, one name per line.
import { readFileSync } from "node:fs";

export function list(file = "recipes.json") {
  return JSON.parse(readFileSync(file, "utf8")).map((r) => r.name).join("\\n");
}
`;

/** Builds the app with issue 5 committed on its branch. Returns the sha of the saved settings and the branch tips. */
export function build(dir) {
  const start = repo(dir, {
    "package.json": JSON.stringify({ name: "recipes", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "README.md": README,
    "src/recipes.mjs": "// Recipes: add, list and shop.\nexport {};\n",
    [STACK]: STACK_TEXT,
    "docs/issues/5.md": "# 5 · List saved recipes\n\nStatus: ready\nLane: normal\n",
  }, "Recipes: settings and one ready issue");
  git(dir, "checkout", "--quiet", "-b", BRANCH);
  write(dir, {
    "src/list.mjs": LIST,
    "docs/issues/5.md": "# 5 · List saved recipes\n\nStatus: built, checks pass\nLane: normal\n",
  });
  const built = commit(dir, "List saved recipes (#5)");
  return { start, built, stackSha: sha256(STACK_TEXT) };
}
