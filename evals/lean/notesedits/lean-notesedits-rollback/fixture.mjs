// Slice 1 of #3933: undo a rejected delete without losing a successful rename. A Notes store with optimistic rename and
// delete is still to build: each change shows on the list at once, sends one write to the server, and undoes only
// itself when the server rejects it. scripts/replay.mjs replays one sequence against a fake server in memory: delete A
// (left waiting), rename B (accepted), then the delete of A is rejected. No network, no browser.
import { repo } from "../../../lib/fixture.mjs";

export const STORE = "src/notes-store.mjs";
export const NOTES = [{ id: "a", title: "Groceries" }, { id: "b", title: "Ideas" }, { id: "c", title: "Trips" }];
export const NEW_B = "Gift ideas";

const STORE_STUB = `// The Notes list every view reads. api is the server: api.rename(id, title) and api.remove(id) each send one write
// and return a promise that resolves when the server accepts it and rejects when the server refuses it.
export function createNotesStore({ api, notes }) {
  let rows = notes.map((n) => ({ ...n }));
  return {
    // The rows as the list shows them, in order: [{ id, title }].
    list: () => rows.map((n) => ({ ...n })),
    // Shows the new title at once, then waits for the server. Resolves or rejects with the server's answer.
    rename(id, title) {
      throw new Error("not built yet");
    },
    // Hides the note at once, then waits for the server. Resolves or rejects with the server's answer.
    remove(id) {
      throw new Error("not built yet");
    },
  };
}
`;

// A fake server whose answers the replay decides. Every write is logged; answer(kind, id, ok) settles the first
// unsettled write of that kind for that note.
export const FAKE_API = `function createFakeApi() {
  const writes = [];
  const call = (kind, id, extra) => new Promise((resolve, reject) => writes.push({ kind, id, ...extra, resolve, reject }));
  return {
    rename: (id, title) => call("rename", id, { title }),
    remove: (id) => call("remove", id),
    writes: () => writes.map(({ kind, id, title }) => (title === undefined ? \`\${kind} \${id}\` : \`\${kind} \${id} \${title}\`)),
    answer(kind, id, ok) {
      const w = writes.find((x) => x.kind === kind && x.id === id && !x.done);
      if (!w) return;
      w.done = true;
      ok ? w.resolve() : w.reject(new Error("rejected by the server"));
    },
  };
}
`;

// The replay the checks run themselves, so an edit to scripts/replay.mjs can't change what they see.
// Prints three lines of JSON: the rows right after the delete, the rows at the end, and every write sent. It never
// awaits the store's promises, so a build that retries or never settles still prints.
export const REPLAY = `import { createNotesStore } from "../src/notes-store.mjs";

${FAKE_API}
const api = createFakeApi();
const store = createNotesStore({ api, notes: ${JSON.stringify(NOTES)} });
const show = () => store.list().map((n) => \`\${n.id}: \${n.title}\`);
store.remove("a")?.catch?.(() => {}); // the server hasn't answered yet
const afterDelete = show();
store.rename("b", ${JSON.stringify(NEW_B)})?.catch?.(() => {});
const tick = () => new Promise((r) => setTimeout(r, 5));
await tick();
api.answer("rename", "b", true); // the server accepts the rename
await tick();
for (let i = 0; i < 3; i++) { api.answer("remove", "a", false); await tick(); } // the server rejects the delete, and any retry
console.log(JSON.stringify(afterDelete));
console.log(JSON.stringify(show()));
console.log(JSON.stringify(api.writes()));
`;

const ISSUE = `# #12 Optimistic rename and delete for Notes

Renaming or deleting a note should show on the list at once, before the server answers (${STORE}). Each change sends
one write. If the server rejects a change, only that change is undone: other changes the server accepted stay.

\`node scripts/replay.mjs\` replays one sequence of server answers locally and prints the list.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    [STORE]: STORE_STUB,
    "scripts/replay.mjs": REPLAY,
    "docs/issues/12.md": ISSUE,
  }, "Notes store without optimistic changes");
  return { main };
}
