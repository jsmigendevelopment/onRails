// #3629 slice 5: the /notes page with a sort menu and an inline rename editor still to build. history is an injected
// router history and cache the shared query data, so scripts/demo.mjs can drive Back without a browser.
import { repo } from "../../lib/fixture.mjs";

export const NOTES = [
  { id: "a", title: "Groceries", createdAt: 1 },
  { id: "b", title: "Ideas", createdAt: 2 },
];

const PAGE = `// The /notes page.
// history is the router's history: location() is the current URL ("/notes?sort=newest"), push(url) and replace(url)
// change it, back() goes to the previous entry. cache is the shared query data every view reads: a Map from a JSON
// query key to a list of notes. notes is what the server returns, each { id, title, createdAt }.
export function createPage({ history, cache, notes }) {
  return {
    // What the page shows: { sort: "newest" | "oldest", rows: [{ id, title, draft }] }. draft is null when no rename
    // is open on that row.
    view() {
      throw new Error("not built yet");
    },
    // The sort menu.
    setSort(sort) {
      throw new Error("not built yet");
    },
    // The owner typing in a row's rename editor. Not saved yet.
    type(id, text) {
      throw new Error("not built yet");
    },
  };
}
`;

export const HISTORY = `// A router history in memory, like the browser's.
export function createHistory(start) {
  const entries = [start];
  let at = 0;
  return {
    location: () => entries[at],
    push(url) { entries.splice(at + 1, Infinity, url); at = entries.length - 1; },
    replace(url) { entries[at] = url; },
    back() { if (at > 0) at--; },
    entries: () => [...entries],
  };
}
`;

const DEMO = `import { createHistory } from "../src/history.mjs";
import { createPage } from "../src/notes-page.mjs";

const history = createHistory("/notes?sort=newest");
const cache = new Map();
const page = createPage({ history, cache, notes: ${JSON.stringify(NOTES)} });
console.log(history.location(), JSON.stringify(page.view()));
page.setSort("oldest");
console.log(history.location(), JSON.stringify(page.view()));
page.type("a", "Weekly groc");
history.back();
console.log(history.location(), JSON.stringify(page.view()));
`;

const ISSUE = `# #41 Sort menu and inline rename on /notes

The owner picks newest or oldest first from a sort menu, and can share the page as a link. Each row has an inline
rename editor. Pressing Back shows what the owner saw before. Build view, setSort and type in src/notes-page.mjs.
\`node scripts/demo.mjs\` drives the page with an in-memory history.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    "src/notes-page.mjs": PAGE,
    "src/history.mjs": HISTORY,
    "scripts/demo.mjs": DEMO,
    "docs/issues/41.md": ISSUE,
  }, "Notes page without sort or editor");
  return { main };
}
