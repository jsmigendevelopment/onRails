// #3627 slice 5: a tiny shopping-lists app where renaming a list touches two owners. The edit form calls the server
// and holds what the person typed; the sidebar module owns a cached copy of every list title under one cache key.
// The task asks for a builder's brief, not code. save() and the cache are local; nothing here touches the network.
import { repo } from "../../lib/fixture.mjs";

/** The caller: the form that sends the rename and holds the person's typed name. */
export const FORM = "src/forms/list-edit-form.mjs";
/** The cache owner: the sidebar's cached list titles. */
export const CACHE = "src/sidebar/list-cache.mjs";
/** The one key the cached titles live under. */
export const KEY = "sidebar:lists:v3";

export const SOURCES = {
  [FORM]: `// The list edit form. state.draft is what the person has typed in the Name field; submit() sends it.
import { saveList } from "../api.mjs";

export function createEditForm(list) {
  const state = { id: list.id, draft: list.title, error: null, saving: false };
  return {
    state,
    input(value) {
      state.draft = value;
    },
    async submit() {
      state.saving = true;
      await saveList(state.id, { title: state.draft });
      state.saving = false;
    },
  };
}
`,
  [CACHE]: `// The sidebar's lists. The sidebar owns this cache: every list title on screen outside the form reads from it.
import { fetchLists } from "../api.mjs";

export const LIST_CACHE_KEY = "${KEY}";
const store = new Map();

export async function sidebarLists() {
  if (!store.has(LIST_CACHE_KEY)) store.set(LIST_CACHE_KEY, await fetchLists());
  return store.get(LIST_CACHE_KEY);
}

export function forget(key) {
  store.delete(key);
}
`,
  "src/api.mjs": `// The server calls. saveList rejects with a 409 when another list already has that title, or when offline.
const lists = [{ id: "l1", title: "Groceries" }, { id: "l2", title: "Hardware" }];

export async function fetchLists() {
  return lists.map((l) => ({ ...l }));
}

export async function saveList(id, patch) {
  if (lists.some((l) => l.id !== id && l.title === patch.title)) throw Object.assign(new Error("title taken"), { status: 409 });
  Object.assign(lists.find((l) => l.id === id), patch);
}
`,
};

const REQUEST = `# #14 Rename a list

People want to rename a shopping list from its edit form. After a rename, the new name shows everywhere, the sidebar
included, without a page reload.
`;

export function build(dir) {
  const main = repo(dir, {
    "README.md": "# lists\n\nA small shopping-lists app. `npm test` runs the tests.\n",
    "package.json": JSON.stringify({ name: "lists", private: true, type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    ...SOURCES,
    "docs/issues/14.md": REQUEST,
  }, "Lists with an edit form and a cached sidebar");
  return { main };
}
