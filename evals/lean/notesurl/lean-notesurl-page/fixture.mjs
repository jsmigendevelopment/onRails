// Slice 4 of #3671: restore how many pages the user has opened. A notes app's list shows five notes and a "More notes"
// button; the count of pages opened lives only in memory, so a reload or a shared link starts over at one page. The
// guidance is "State in the URL" in .agents/skills/stack-tanstack-start/references/routes-data.md: page counts are
// search params, and the route's search parser fills defaults and falls back on bad values, so a bad link still opens.
import { repo } from "../../../lib/fixture.mjs";

export const LIST = "src/notes-list.mjs";
export const PAGE_SIZE = 5;

const TITLES = ["Groceries", "Ideas", "Trips", "Books", "Garden", "Recipes", "Gifts", "Work", "Movies", "Repairs",
  "Taxes", "Running", "Music", "Birthdays", "Plants", "Car", "Packing", "Podcasts"];
export const NOTES = TITLES.map((title, i) => ({ id: `n${i + 1}`, title }));

export const HISTORY = `// A router history in memory, like the browser's. location() is the current URL, path and query ("/notes?x=1").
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

const LIST_SRC = `// The /notes list, a page at a time. more() is a click on "More notes".
// history is the router's history (src/history.mjs). notes is what the server returns, newest first, each { id, title }.
export function createList({ history, notes, pageSize }) {
  let pages = 1;
  return {
    // The rows on screen, { id, title } each.
    rows: () => notes.slice(0, pages * pageSize).map((n) => ({ id: n.id, title: n.title })),
    more() {
      pages += 1;
    },
  };
}
`;

const DEMO = `import { createHistory } from "../src/history.mjs";
import { createList } from "../src/notes-list.mjs";

const notes = ${JSON.stringify(NOTES)};
const history = createHistory("/notes");
const list = createList({ history, notes, pageSize: ${PAGE_SIZE} });
list.more();
list.more();
console.log(history.location(), list.rows().length, "notes");
`;

const ISSUE = `# #61 Keep the notes I've opened

The /notes list shows ${PAGE_SIZE} notes and a "More notes" button that shows ${PAGE_SIZE} more each click. Owners click it a
few times, then reload the page or send the link to someone, and the list starts over at the first ${PAGE_SIZE}. Coming
back to that link should show as many notes as they had open. Links to /notes sent before this change still open.
Build it in ${LIST}. \`node scripts/demo.mjs\` clicks "More notes" twice and prints the URL and how many notes show.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    "src/history.mjs": HISTORY,
    [LIST]: LIST_SRC,
    "scripts/demo.mjs": DEMO,
    "docs/issues/61.md": ISSUE,
  }, "Notes list that pages in memory");
  return { main };
}
