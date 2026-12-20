// #3207 slice 2: the query recipes teach row-scoped rollback, as the Notes module does it. A failed optimistic write
// puts back only its own row in the cache as it is then, never a snapshot of the whole earlier list, and pending state
// is per row, so only that row's buttons wait. The test runs the recipe's own snippet against a small in-memory cache.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const QUERY = "stack-tanstack-start/references/tanstack/query.md";
const ROUTES = "stack-tanstack-start/references/routes-data.md";
const MIRRORS = [".agents/skills", ".claude/skills"];

const recipe = read(`.agents/skills/${QUERY}`);
const writes = recipe.slice(recipe.indexOf("\n## Writes\n"), recipe.indexOf("\n## Reads\n"));
const [snippet] = [...writes.matchAll(/```js\n([^]*?)```/g)].map(([, code]) => code);
// The documented code, as written, with its three functions handed back.
const { changeRow, restoreRow, pendingRowId } = new Function(`${snippet}\nreturn { changeRow, restoreRow, pendingRowId }`)();

/** The slice of QueryClient the snippet uses: prefix reads, writes with an updater, and cancel. */
function fakeCache(entries) {
  const data = new Map(entries.map(([key, rows]) => [JSON.stringify(key), rows]));
  const under = (prefix) => [...data.keys()].filter((k) => JSON.stringify(JSON.parse(k).slice(0, prefix.length)) === JSON.stringify(prefix));
  return {
    cancelled: [],
    async cancelQueries({ queryKey }) { this.cancelled.push(queryKey); },
    getQueriesData: ({ queryKey }) => under(queryKey).map((k) => [JSON.parse(k), data.get(k)]),
    setQueryData(key, next) {
      const k = JSON.stringify(key);
      data.set(k, typeof next === "function" ? next(data.get(k)) : next);
    },
    get: (key) => data.get(JSON.stringify(key)),
  };
}

const A = { id: "a", title: "Alpha" };
const B = { id: "b", title: "Beta" };
const C = { id: "c", title: "Gamma" };
const NEWEST = ["notes", "list", { sort: "newest" }];
const RECENT = ["notes", "list", { sort: "newest", limit: 5 }];
const OTHER = ["profile"];
const remove = (id) => (rows) => rows.filter((row) => row.id !== id);
const rename = (id, title) => (rows) => rows.map((row) => (row.id === id ? { ...row, title } : row));

test("AC-3207-2: WHEN deleting A fails after B was renamed THEN the recipe restores A and keeps the new name for B", async () => {
  assert.ok(snippet, "the Writes section carries the row rollback snippet");
  const cache = fakeCache([[NEWEST, [A, B, C]], [RECENT, [A, B]], [OTHER, [A]]]);
  const prefix = ["notes", "list"];

  // Delete A (pending), then rename B, which the server accepts.
  const undoA = await changeRow(cache, prefix, "a", remove("a"));
  const undoB = await changeRow(cache, prefix, "b", rename("b", "Beta 2"));
  assert.deepEqual(cache.get(NEWEST), [B, C].map((r) => (r.id === "b" ? { ...r, title: "Beta 2" } : r)));
  assert.equal(typeof undoB, "function");
  assert.deepEqual(cache.cancelled, [prefix, prefix], "each write cancels the module's lists first");

  // A's delete fails: only A comes back, in its place, in every cached list; B keeps its new name.
  undoA();
  assert.deepEqual(cache.get(NEWEST), [A, { ...B, title: "Beta 2" }, C]);
  assert.deepEqual(cache.get(RECENT), [A, { ...B, title: "Beta 2" }]);
  assert.deepEqual(cache.get(OTHER), [A], "a cache outside the prefix is never touched");

  // A failed rename restores that row's title only, even after other rows changed.
  const undoC = await changeRow(cache, prefix, "c", rename("c", "Gamma 2"));
  await changeRow(cache, prefix, "a", remove("a"));
  undoC();
  assert.deepEqual(cache.get(NEWEST), [{ ...B, title: "Beta 2" }, C]);
  assert.deepEqual(restoreRow([B], A, 0), [A, B], "a missing row goes back where it was");
});

test("AC-3207-2: WHEN A's delete is pending and B's rename has settled THEN only A is pending", () => {
  const mutations = [
    { state: { status: "pending", variables: { id: "a" } } },
    { state: { status: "success", variables: { id: "b", title: "Beta 2" } } },
    { state: { status: "pending", variables: { title: "New note" } } },
  ];
  // useMutationState({ filters: { mutationKey, status: 'pending' }, select: pendingRowId }), as the recipe says.
  const pending = mutations.filter((m) => m.state.status === "pending").map(pendingRowId);
  assert.deepEqual(pending.filter(Boolean), ["a"]);
  const disabled = [A, B, C].filter((row) => pending.includes(row.id)).map((row) => row.id);
  assert.deepEqual(disabled, ["a"], "only A's buttons wait; B and C stay enabled");
  assert.ok(writes.includes("useMutationState({ filters: { mutationKey, status: 'pending' }, select: pendingRowId })"));
});

test("AC-3207-2: WHEN reading the write rules THEN both recipes describe a one-row rollback and the mirrors match", () => {
  for (const ref of [QUERY, ROUTES]) assert.equal(read(`${MIRRORS[1]}/${ref}`), read(`${MIRRORS[0]}/${ref}`), `${ref} is mirrored`);
  assert.match(writes, /The snapshot is the changed row alone, and the rollback puts back only that row in the cache as it is then, never the whole earlier list\./);
  assert.match(writes, /Delete A, rename B, and A's delete fails: A comes back and B keeps its new name\./);
  const routes = read(`.agents/skills/${ROUTES}`);
  const rule = routes.split("\n").find((l) => l.startsWith("- **Optimistic writes**")) ?? "";
  assert.match(rule, /changes that one row in every cached copy and returns its rollback, which puts back only that row in the cache as it is then/);
  assert.match(rule, /Pending is per row \(`usePendingRows\(notesKeys\.all\)` reads each pending write's row ID\), so only that row's buttons wait;/);
  assert.doesNotMatch(rule, /snapshots and changes every cached copy/, "the old whole-copy snapshot wording is gone");
});
