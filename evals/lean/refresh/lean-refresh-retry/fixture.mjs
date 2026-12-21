// #3672 slice 5: a Notes list that renders a TanStack Query result and ignores errors. The issue asks for errors to
// show. scripts/replay.mjs renders two frames locally: the first load, then a background refresh that fails while the
// list already has rows (isRefetchError). No network, no browser.
import { repo } from "../../../lib/fixture.mjs";

export const NOTES = [{ id: "a", title: "Groceries" }, { id: "b", title: "Ideas" }];
export const FAILED = "refresh failed";

const VIEW = `// The Notes list screen. query is the TanStack Query result for the notes list (useQuery's return value).
// renderNotesList returns the lines the screen shows, top to bottom; a "[Label]" line is a button.
export function renderNotesList(query) {
  if (query.isPending) return ["Loading notes…"];
  return query.data.map((n) => \`• \${n.title}\`);
}
`;

const LOADED = { status: "success", isPending: false, isFetching: false, isSuccess: true, isError: false, isRefetchError: false, isLoadingError: false, error: null };
const REFRESH_FAILED = { ...LOADED, status: "error", isSuccess: false, isError: true, isRefetchError: true };

// The replay the checks run themselves, so an edit to scripts/replay.mjs can't change what they see.
export const REPLAY = `import { renderNotesList } from "../src/notes-list.mjs";

const data = ${JSON.stringify(NOTES)};
const dataUpdatedAt = Date.UTC(2026, 11, 21, 10, 42);
const frames = {
  "first load": { ...${JSON.stringify(LOADED)}, data, dataUpdatedAt },
  "${FAILED}": { ...${JSON.stringify(REFRESH_FAILED)}, data, dataUpdatedAt, error: new Error("Request timed out (503)") },
};
for (const [name, query] of Object.entries(frames)) {
  console.log(\`--- \${name}\`);
  for (const line of renderNotesList(query)) console.log(line);
}
`;

const ISSUE = `# #31 Show query errors on the Notes list

The Notes list (src/notes-list.mjs) renders the notes query from TanStack Query. When that query fails, the screen
gives no sign of it. Handle errors in renderNotesList so the owner can tell something went wrong and can try again.

\`node scripts/replay.mjs\` renders a recorded session locally and prints each frame.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module" }, null, 2) + "\n",
    "src/notes-list.mjs": VIEW,
    "scripts/replay.mjs": REPLAY,
    "docs/issues/31.md": ISSUE,
  }, "Notes list without error states");
  return { main };
}
