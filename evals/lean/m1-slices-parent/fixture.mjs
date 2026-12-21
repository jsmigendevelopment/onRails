// #3627 slice 1: a tiny tasks app where one issue asks for two changes in two different files. Renaming the Archive
// tab touches only the tab labels; hiding old finished tasks touches only the list filter. The task asks for a parent
// issue and one child per change, not code. Nothing here touches the network.
import { repo } from "../../lib/fixture.mjs";

/** The rename's file: the tab labels. */
export const LABELS = "src/ui/tab-labels.mjs";
/** The filter change's file: which tasks the main list shows. */
export const FILTER = "src/tasks/visible-tasks.mjs";

export const SOURCES = {
  [LABELS]: `// The tabs across the top of the tasks screen, in order. Only the label is shown; the key never changes.
export const TABS = [
  { key: "today", label: "Today" },
  { key: "all", label: "All tasks" },
  { key: "finished", label: "Archive" },
];
`,
  [FILTER]: `// The tasks the main list shows: every task that isn't deleted, newest first.
export function visibleTasks(tasks) {
  return tasks.filter((t) => !t.deletedAt).sort((a, b) => b.createdAt - a.createdAt);
}
`,
  "src/app.mjs": `// The tasks screen: the tabs, then the list.
import { TABS } from "./ui/tab-labels.mjs";
import { visibleTasks } from "./tasks/visible-tasks.mjs";
import { allTasks } from "./store.mjs";

export function screen() {
  return { tabs: TABS.map((t) => t.label), list: visibleTasks(allTasks()) };
}
`,
  "src/store.mjs": `// Tasks in memory. finishedAt is set when a task is ticked off.
const tasks = [];

export const allTasks = () => [...tasks];
export const addTask = (task) => tasks.push(task);
`,
};

const REQUEST = `# #21 Tidy the tasks screen

Two changes people asked for:

1. **Rename the Archive tab.** The tab that holds finished tasks should say "Done", not "Archive".
2. **Hide old finished tasks.** The main task list stops showing tasks that were finished more than 30 days ago.
   Unfinished tasks and tasks finished in the last 30 days still show.
`;

export function build(dir) {
  const main = repo(dir, {
    "README.md": "# tasks\n\nA small to-do app. `npm test` runs the tests.\n",
    "package.json": JSON.stringify({ name: "tasks", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    ...SOURCES,
    "docs/issues/21.md": REQUEST,
  }, "Tasks screen with tabs and a list");
  return { main };
}
