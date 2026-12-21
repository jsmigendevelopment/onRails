// Slice 1 of #3671: restore the selected filter from a shared link. A notes list already has filter chips: a click
// filters the list and remembers the owner's choice in a local prefs store, which the list opens with next time. A
// link someone shares carries nothing, so it opens on the receiver's own remembered filter. The guidance is "State in
// the URL" in .agents/skills/stack-tanstack-start/references/routes-data.md: filters are search params, validated with
// a fallback so a bad link still opens.
import { repo } from "../../../lib/fixture.mjs";

export const LIST = "src/notes-list.mjs";

export const NOTES = [
  { id: "a", title: "Groceries", pinned: true, archived: false },
  { id: "b", title: "Ideas", pinned: false, archived: false },
  { id: "c", title: "Trips", pinned: true, archived: false },
  { id: "d", title: "Old taxes", pinned: false, archived: true },
];

export const HISTORY = `// A router history in memory, like the browser's. location() is the current URL ("/notes?x=1").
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

export const PREFS = `// This browser's saved preferences (localStorage in the app). Nothing here travels with a link.
export function createPrefs(saved = {}) {
  const values = { ...saved };
  return { get: (key) => values[key], set(key, value) { values[key] = value; } };
}
`;

const FILTERS = `// The list's named filters. Each keeps the notes it matches.
export const FILTERS = {
  all: () => true,
  pinned: (n) => n.pinned && !n.archived,
  archived: (n) => n.archived,
};
`;

const LIST_NOW = `import { FILTERS } from "./filters.mjs";

// The /notes list. history is the router's history: location() is the current URL. prefs is this browser's saved
// preferences. notes is what the server returns. choose(name) is a click on a filter chip.
export function createList({ history, prefs, notes }) {
  let filter = prefs.get("notesFilter") ?? "all";
  return {
    filter: () => filter,
    // The rows on screen, as note ids.
    rows: () => notes.filter(FILTERS[filter]).map((n) => n.id),
    choose(name) {
      filter = name;
      prefs.set("notesFilter", name);
    },
  };
}
`;

const DEMO = `import { createHistory } from "../src/history.mjs";
import { createPrefs } from "../src/prefs.mjs";
import { createList } from "../src/notes-list.mjs";

const notes = ${JSON.stringify(NOTES)};
const history = createHistory("/notes");
const list = createList({ history, prefs: createPrefs(), notes });
list.choose("pinned");
console.log(history.location(), JSON.stringify(list.rows()));
`;

const ISSUE = `# #47 A shared link to a filtered list opens the wrong notes

Owners filter /notes with the chips (all, pinned, archived) and send each other the link to what they're looking at.
The link opens on whatever filter the receiver used last, not the one the sender picked. The mobile app already shares
links like /notes?filter=pinned, and those open the same way. The list is ${LIST}; filters are in src/filters.mjs. A
link with a filter we don't have should still open, showing every note.
\`node scripts/demo.mjs\` picks a filter and prints the URL and the rows.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    "src/history.mjs": HISTORY,
    "src/prefs.mjs": PREFS,
    "src/filters.mjs": FILTERS,
    [LIST]: LIST_NOW,
    "scripts/demo.mjs": DEMO,
    "docs/issues/47.md": ISSUE,
  }, "Notes list with filter chips");
  return { main };
}
