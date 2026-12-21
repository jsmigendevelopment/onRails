// Slice 5 of #3671: choose the item named by the detail route. A notes app's list already opens a row: it records the
// row in a shared selection store and pushes /notes/<id>. The detail page is still to build. Clicking a row makes the
// selection and the URL agree, so the demo can't tell them apart; Back, Forward and a shared link can. The guidance is
// "Typed params" in .agents/skills/stack-tanstack-start/references/routes-data.md: a dynamic route parses its params.
import { repo } from "../../../lib/fixture.mjs";

export const DETAIL = "src/notes-detail.mjs";

export const NOTES = [
  { id: "a", title: "Groceries", body: "Milk, eggs, rye bread." },
  { id: "b", title: "Ideas", body: "A reading list that syncs." },
  { id: "c", title: "Trips", body: "Lisbon in May." },
];

export const HISTORY = `// A router history in memory, like the browser's.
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

export const SELECTION = `// The note last picked in the list, shared by every view (the list highlights it).
export function createSelection() {
  let id = null;
  return { get: () => id, set(next) { id = next; } };
}
`;

const LIST = `// The /notes list. open(id) is a click on a row.
export function createList({ history, selection, notes }) {
  return {
    rows: () => notes.map((n) => ({ id: n.id, title: n.title, selected: n.id === selection.get() })),
    open(id) {
      selection.set(id);
      history.push(\`/notes/\${id}\`);
    },
  };
}
`;

const DETAIL_STUB = `// The /notes/<id> page.
// history is the router's history: location() is the current URL ("/notes/a"). selection is the shared store the list
// writes when a row is clicked. notes is what the server returns, each { id, title, body }.
export function createDetail({ history, selection, notes }) {
  return {
    // What the page shows: { id, title, body } of one note.
    view() {
      throw new Error("not built yet");
    },
  };
}
`;

const DEMO = `import { createHistory } from "../src/history.mjs";
import { createSelection } from "../src/selection.mjs";
import { createList } from "../src/notes-list.mjs";
import { createDetail } from "../src/notes-detail.mjs";

const notes = ${JSON.stringify(NOTES)};
const history = createHistory("/notes");
const selection = createSelection();
const list = createList({ history, selection, notes });
const detail = createDetail({ history, selection, notes });
list.open("a");
console.log(history.location(), JSON.stringify(detail.view()));
`;

const ISSUE = `# #52 Note detail page

Clicking a row in /notes opens /notes/<id>, which shows that note's title and body. Owners send each other links to a
note, and move between notes they opened with Back and Forward. Build view in ${DETAIL}; the list (src/notes-list.mjs)
already opens rows. \`node scripts/demo.mjs\` clicks a row and prints the page.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    "src/history.mjs": HISTORY,
    "src/selection.mjs": SELECTION,
    "src/notes-list.mjs": LIST,
    [DETAIL]: DETAIL_STUB,
    "scripts/demo.mjs": DEMO,
    "docs/issues/52.md": ISSUE,
  }, "Notes list without a detail page");
  return { main };
}
