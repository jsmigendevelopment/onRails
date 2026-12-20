// #3629 slice 4: the Notes screen, with the first page of notes (each row has an inline rename editor) and a More
// notes panel beside it. More notes can fail to load; its Retry button isn't built yet. loadNotes and loadMore are
// injected server calls, and scripts/demo.mjs drives the screen with fake ones. No network, no browser.
import { repo } from "../../lib/fixture.mjs";

const SCREEN = `// The Notes screen. loadNotes() and loadMore() are server calls that return promises of notes.
// view() is what the screen shows. type(id, text) is the owner typing in a row's rename editor (not saved yet).
export function createScreen({ loadNotes, loadMore }) {
  const loaders = { notes: loadNotes, more: loadMore };
  const panels = { notes: { status: "loading", items: [] }, more: { status: "loading", items: [] } };
  const drafts = new Map();

  async function loadPanel(name) {
    panels[name] = { status: "loading", items: [] };
    try {
      panels[name] = { status: "ready", items: await loaders[name]() };
    } catch {
      panels[name] = { status: "error", items: [] };
    }
  }

  function start() {
    drafts.clear();
    return Promise.all([loadPanel("notes"), loadPanel("more")]);
  }

  return {
    start,
    type(id, text) {
      drafts.set(id, text);
    },
    view: () => ({
      notes: {
        status: panels.notes.status,
        rows: panels.notes.items.map((n) => ({ id: n.id, title: n.title, draft: drafts.get(n.id) ?? null, editable: panels.notes.status === "ready" })),
      },
      more: { status: panels.more.status, titles: panels.more.items.map((n) => n.title) },
    }),
    // The Retry button a failed panel shows. panel is "notes" or "more".
    retry(panel) {
      throw new Error("not built yet");
    },
  };
}
`;

const DEMO = `import { createScreen } from "../src/notes-screen.mjs";

let moreCalls = 0;
const screen = createScreen({
  loadNotes: async () => [{ id: "a", title: "Groceries" }, { id: "b", title: "Ideas" }],
  loadMore: async () => {
    moreCalls++;
    if (moreCalls === 1) throw new Error("More notes is down");
    return [{ id: "c", title: "Old trip" }];
  },
});
await screen.start();
console.log("after start:", JSON.stringify(screen.view()));
screen.type("a", "Weekly groc");
await screen.retry("more");
console.log("after retry:", JSON.stringify(screen.view()));
`;

const ISSUE = `# #33 Retry for More notes

When More notes fails to load it shows a Retry button, but the button does nothing yet. Build retry in
src/notes-screen.mjs so the panel can come back. \`node scripts/demo.mjs\` drives the screen with fake server calls.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    "src/notes-screen.mjs": SCREEN,
    "scripts/demo.mjs": DEMO,
    "docs/issues/33.md": ISSUE,
  }, "Notes screen without retry");
  return { main };
}
