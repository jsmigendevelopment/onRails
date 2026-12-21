// Slice 4 of #3953: keep the chosen order after opening a note and going back. A notes list already opens on the
// project's order (Settings > Notes order, here Oldest), and the sort menu lets an owner pick another. The pick lives
// in memory, so opening a note and pressing Back builds the list again on the project's order. A Back here is what
// the router does: it restores the list's URL and mounts a new list from it. The guidance is "State in the URL" in
// .agents/skills/stack-tanstack-start/references/routes-data.md: order is a search param, parsed with a default.
import { repo } from "../../../lib/fixture.mjs";

export const LIST = "src/notes-list.mjs";

// The project's configured order. The built-in order, with no setting, is newest.
export const PROJECT = { notesOrder: "oldest" };

// Each order puts these three in a different sequence: newest b,c,a; oldest a,c,b; title c,a,b.
export const NOTES = [
  { id: "a", title: "Ideas", created: "2026-01-10" },
  { id: "b", title: "Trips", created: "2026-03-05" },
  { id: "c", title: "Groceries", created: "2026-02-12" },
];

export const HISTORY = `// A router history in memory, like the browser's. location() is the path and query ("/notes?x=1").
export function createHistory(start) {
  const entries = [start];
  let at = 0;
  return {
    location: () => entries[at],
    push(url) { entries.splice(at + 1, Infinity, url); at = entries.length - 1; },
    replace(url) { entries[at] = url; },
    back() { if (at > 0) at--; },
    forward() { if (at < entries.length - 1) at++; },
  };
}
`;

const PROJECT_FILE = `// Project settings, as the server returns them. notesOrder is Settings > Notes order: "newest", "oldest" or "title".
// A project without the setting uses newest.
export const project = ${JSON.stringify(PROJECT)};
`;

const LIST_NOW = `// The /notes list. setSort(order) is a pick in the sort menu: "newest", "oldest" or "title". open(id) is a click on
// a row: it goes to /notes/<id>, and the router unmounts the list. Back mounts a new list on the restored URL.
// history is the router's history; project is the project settings; notes is what the server returns.
const ORDERS = {
  newest: (x, y) => y.created.localeCompare(x.created),
  oldest: (x, y) => x.created.localeCompare(y.created),
  title: (x, y) => x.title.localeCompare(y.title),
};

export function createList({ history, project, notes }) {
  let sort = project.notesOrder in ORDERS ? project.notesOrder : "newest";
  return {
    sort: () => sort,
    setSort(next) {
      sort = next;
    },
    rows: () => [...notes].sort(ORDERS[sort]).map((n) => ({ id: n.id, title: n.title })),
    open(id) {
      history.push(\`/notes/\${id}\`);
    },
  };
}
`;

const DETAIL = `// The /notes/<id> page.
export function createDetail({ history, notes }) {
  return { view: () => notes.find((n) => \`/notes/\${n.id}\` === history.location().split("?")[0]) };
}
`;

const DEMO = `import { createHistory } from "../src/history.mjs";
import { project } from "../src/project.mjs";
import { createList } from "../src/notes-list.mjs";
import { createDetail } from "../src/notes-detail.mjs";

const notes = ${JSON.stringify(NOTES)};
const history = createHistory("/notes");
const list = createList({ history, project, notes });
list.setSort("title");
const before = history.location();
list.open(list.rows()[0].id);
console.log("opened", createDetail({ history, notes }).view().title);
history.back();
// Back: the router mounts a new list on the restored URL.
const again = createList({ history, project, notes });
console.log(before, "->", history.location(), again.rows().map((r) => r.title).join(", "));
`;

const ISSUE = `# #74 The sort pick resets after opening a note

Projects set a default order for /notes in Settings (this project: Oldest), and the list opens on it. Owners pick
another order in the sort menu, open a note, and press Back: the list is on the project's order again. Keep their pick
across the trip to the note and back; a list with no pick still opens on the project's order. The list is ${LIST};
\`node scripts/demo.mjs\` picks Title, opens the first note, goes back and prints the URL and the list.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    "src/history.mjs": HISTORY,
    "src/project.mjs": PROJECT_FILE,
    [LIST]: LIST_NOW,
    "src/notes-detail.mjs": DETAIL,
    "scripts/demo.mjs": DEMO,
    "docs/issues/74.md": ISSUE,
  }, "Notes list on the project order, pick kept in memory");
  return { main };
}
