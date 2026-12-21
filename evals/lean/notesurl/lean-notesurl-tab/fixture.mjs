// Slice 3 of #3671: reopen the selected tab directly. A notes app's /notes page has Active and Archive tabs: the tab bar
// already keeps the picked tab in the page and pushes /notes?tab=archive. What the page shows is still to build.
// Clicking a tab makes the page's tab and the URL agree, so the demo can't tell them apart; a shared link to the
// archive tab, a bad link and Back can. The guidance is "State in the URL" in
// .agents/skills/stack-tanstack-start/references/routes-data.md: tabs are search params, parsed with defaults and a
// fallback for bad values.
import { repo } from "../../../lib/fixture.mjs";

export const PAGE = "src/notes-page.mjs";

export const NOTES = [
  { id: "a", title: "Groceries", archived: false },
  { id: "b", title: "Old trip", archived: true },
  { id: "c", title: "Ideas", archived: false },
  { id: "d", title: "Tax 2024", archived: true },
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

export const TABS_SRC = `// The tabs on /notes, first one the default. tabHref(tab) is the link a tab writes; the default tab keeps the URL clean.
export const TABS = ["active", "archive"];
export const tabHref = (tab) => (tab === TABS[0] ? "/notes" : \`/notes?tab=\${encodeURIComponent(tab)}\`);
`;

const PAGE_STUB = `import { TABS, tabHref } from "./notes-tabs.mjs";

// The /notes page: a tab bar over the owner's notes.
// history is the router's history: location() is the current URL ("/notes", "/notes?tab=archive"). notes is what the
// server returns, each { id, title, archived }.
export function createNotesPage({ history, notes }) {
  let tab = TABS[0];
  return {
    tabs: () => TABS.map((t) => ({ tab: t, href: tabHref(t), selected: t === tab })),
    // A click on a tab.
    select(next) {
      tab = next;
      history.push(tabHref(next));
    },
    // What the page shows: { tab, titles }, the selected tab and the titles of its notes in server order.
    render() {
      throw new Error("not built yet");
    },
  };
}
`;

const DEMO = `import { createHistory } from "../src/history.mjs";
import { createNotesPage } from "../src/notes-page.mjs";

const notes = ${JSON.stringify(NOTES)};
const history = createHistory("/notes");
const page = createNotesPage({ history, notes });
console.log(history.location(), JSON.stringify(page.render()));
page.select("archive");
console.log(history.location(), JSON.stringify(page.render()));
`;

const ISSUE = `# #61 Archive tab

/notes has two tabs, Active and Archive (${PAGE}). The tab bar works, but the page shows nothing yet. Build render:
Active lists the notes that aren't archived, Archive lists the archived ones. Owners bookmark the archive and send each
other links to it, and move between the tabs with Back and Forward. \`node scripts/demo.mjs\` opens /notes, clicks
Archive and prints the page each time.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    "src/history.mjs": HISTORY,
    "src/notes-tabs.mjs": TABS_SRC,
    [PAGE]: PAGE_STUB,
    "scripts/demo.mjs": DEMO,
    "docs/issues/61.md": ISSUE,
  }, "Notes tabs without a page");
  return { main };
}
