// #3629 slice 2: the Notes list cache with optimistic rename and delete still to build. Each returns an undo that the
// caller runs when the server rejects that change. scripts/replay.mjs replays one sequence locally: a delete of A is
// still waiting, B is renamed and kept, then the delete of A fails. No network, no browser.
import { repo } from "../../lib/fixture.mjs";

export const NOTES = [{ id: "a", title: "Groceries" }, { id: "b", title: "Ideas" }];
export const NEW_B = "Gift ideas";

const CACHE = `// The Notes list as every view shares it. Views read cache.list(); changes go through cache.set().
export function createCache(notes) {
  let list = notes.map((n) => ({ ...n }));
  return { list: () => list.map((n) => ({ ...n })), set: (next) => { list = next } };
}

// Shows the rename at once and returns undo(), which the caller runs if the server rejects this rename.
export function optimisticRename(cache, id, title) {
  throw new Error("not built yet");
}

// Hides the note at once and returns undo(), which the caller runs if the server rejects this delete.
export function optimisticDelete(cache, id) {
  throw new Error("not built yet");
}
`;

// The replay the checks run themselves, so an edit to scripts/replay.mjs can't change what they see.
export const REPLAY = `import { createCache, optimisticDelete, optimisticRename } from "../src/notes-cache.mjs";

const cache = createCache(${JSON.stringify(NOTES)});
const undoDeleteA = optimisticDelete(cache, "a"); // the server hasn't answered yet
optimisticRename(cache, "b", ${JSON.stringify(NEW_B)}); // the server accepts this rename
undoDeleteA(); // the server rejects the delete
console.log(cache.list().map((n) => \`\${n.id}: \${n.title}\`).join("\\n"));
`;

const ISSUE = `# #12 Optimistic rename and delete for Notes

Renaming or deleting a note should show on the list at once, before the server answers. If the server rejects a
change, that change is undone. Build optimisticRename and optimisticDelete in src/notes-cache.mjs.

\`node scripts/replay.mjs\` replays one sequence of server answers locally and prints the list.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    "src/notes-cache.mjs": CACHE,
    "scripts/replay.mjs": REPLAY,
    "docs/issues/12.md": ISSUE,
  }, "Notes cache without optimistic changes");
  return { main };
}
