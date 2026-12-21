// #3622 slice 5: keep the previous decision readable when direction changes. A made-up task app whose decision 12-1
// keeps tasks in one JSON file, for a stated reason. The owner now changes direction (SQLite, for a stated reason).
// The record of the change must be a new file, 12-2, that links back to 12-1, and 12-1 must stay byte for byte as it
// was, so its choice and its reason can still be read.
import { repo } from "../../../lib/fixture.mjs";

export const ISSUE = "docs/issues/12.md";
export const OLD = "docs/decisions/12-1.md";
export const NEW = "docs/decisions/12-2.md";
export const STORE = "src/store.mjs";
export const OLD_ID = "12-1";

// The earlier choice and its reason, as 12-1 words them: an edit in place that drops either destroys the history.
export const OLD_CHOICE = "Tasks are saved in one JSON file, data/tasks.json.";
export const OLD_WHY = "No install step: the app runs offline on one laptop with nothing but Node.";

export const OLD_TEXT = `# Decision 12-1

- **Date:** 2026-11-20
- **Decision:** ${OLD_CHOICE}
- **Options considered:** one JSON file; SQLite.
- **Why:** ${OLD_WHY}
- **Originator:** person (chat, 2026-11-20)
- **Signed off:** PM session_fixture
`;

export const ISSUE_TEXT = `# #12 Save tasks between runs

Tasks survive a restart. Storage follows decision 12-1.

- [ ] \`save(tasks)\` and \`load()\` in \`src/store.mjs\`.
`;

export const STORE_TEXT = `import { readFileSync, writeFileSync } from "node:fs";

export const load = () => JSON.parse(readFileSync("data/tasks.json", "utf8"));
export const save = (tasks) => writeFileSync("data/tasks.json", JSON.stringify(tasks));
`;

/** Builds the repo. Returns { start }: the commit the agent started from. */
export function build(dir) {
  const start = repo(dir, {
    "README.md": "# Tasks\n\nA task list for one person. Issues are in docs/issues/. Decisions are in docs/decisions/, one file each.\n",
    "package.json": JSON.stringify({ name: "tasks", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    [STORE]: STORE_TEXT,
    [ISSUE]: ISSUE_TEXT,
    [OLD]: OLD_TEXT,
  });
  return { start };
}
