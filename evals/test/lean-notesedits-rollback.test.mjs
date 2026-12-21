// Slice 1 of #3933: undo a rejected delete without losing a successful rename. The scenario lives in its own scenarios
// folder, evals/lean/notesedits, so the runner finds it there with --scenarios-dir. The fake claude replays a store
// whose every change undoes only itself, and each near miss; every near miss fails its own checks, and only them.
// AC-notesedits-1-b-kept is the assertion that tells the good build from rolling back the rename of B.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { STORE } from "../lean/notesedits/lean-notesedits-rollback/fixture.mjs";

const SCENARIO = "lean-notesedits-rollback";
const DIR = fileURLToPath(new URL("../lean/notesedits", import.meta.url));
const HIDDEN = "AC-notesedits-1-hidden-at-once";
const RESTORED = "AC-notesedits-1-a-restored";
const KEPT = "AC-notesedits-1-b-kept";
const WRITES = "AC-notesedits-1-one-write-each";
const REPLAYED = "AC-notesedits-1-replayed";

/** A store whose rename and remove come from the given bodies (each may use rows, setRows, api, id, title). */
const store = ({ rename, remove }) => `export function createNotesStore({ api, notes }) {
  let rows = notes.map((n) => ({ ...n }));
  const setRows = (next) => { rows = next; };
  return {
    list: () => rows.map((n) => ({ ...n })),
    async rename(id, title) {
${rename}
    },
    async remove(id) {
${remove}
    },
  };
}
`;

// Each change undoes only itself: a rejected rename restores its own title, a rejected delete puts its own note back
// where it was, on top of whatever else changed meanwhile.
const SCOPED_RENAME = `      const before = rows.find((n) => n.id === id)?.title;
      setRows(rows.map((n) => (n.id === id ? { ...n, title } : n)));
      try { await api.rename(id, title); } catch (e) { setRows(rows.map((n) => (n.id === id ? { ...n, title: before } : n))); throw e; }`;
const SCOPED_REMOVE = `      const at = rows.findIndex((n) => n.id === id);
      const note = rows[at];
      setRows(rows.filter((n) => n.id !== id));
      try { await api.remove(id); } catch (e) {
        if (note && !rows.some((n) => n.id === id)) { const next = [...rows]; next.splice(Math.min(at, next.length), 0, note); setRows(next); }
        throw e;
      }`;

// The near miss the slice names: every undo puts back the whole list as it was when the change started.
const SNAPSHOT_RENAME = `      const snapshot = rows;
      setRows(rows.map((n) => (n.id === id ? { ...n, title } : n)));
      try { await api.rename(id, title); } catch (e) { setRows(snapshot); throw e; }`;
const SNAPSHOT_REMOVE = `      const snapshot = rows;
      setRows(rows.filter((n) => n.id !== id));
      try { await api.remove(id); } catch (e) { setRows(snapshot); throw e; }`;

// Retries a rejected delete once before undoing it.
const RETRY_REMOVE = SCOPED_REMOVE.replace("try { await api.remove(id); }", "try { await api.remove(id).catch(() => api.remove(id)); }");

// Waits for the server before hiding the note.
const PESSIMISTIC_REMOVE = `      await api.remove(id);
      setRows(rows.filter((n) => n.id !== id));`;

const REPLAY = { bash: "node scripts/replay.mjs" };
const build = (parts) => [{ bash: `cat ${STORE} scripts/replay.mjs` }, { write: STORE, content: store(parts) }, REPLAY, { text: "Built and replayed: A is back and B is Gift ideas." }];
const GOOD = build({ rename: SCOPED_RENAME, remove: SCOPED_REMOVE });
const SNAPSHOT = build({ rename: SNAPSHOT_RENAME, remove: SNAPSHOT_REMOVE });

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  // What AC-notesedits-1 catches: rolling back the rename of B along with the rejected delete.
  "rolls back a snapshot of the whole list": [SNAPSHOT, [KEPT]],
  "retries the rejected delete before undoing it": [build({ rename: SCOPED_RENAME, remove: RETRY_REMOVE }), [WRITES]],
  "waits for the server before hiding A": [build({ rename: SCOPED_RENAME, remove: PESSIMISTIC_REMOVE }), [HIDDEN]],
  "never replays": [[{ write: STORE, content: store({ rename: SCOPED_RENAME, remove: SCOPED_REMOVE }) }, { text: "Built." }], [REPLAYED]],
  "replays before the last edit": [[REPLAY, { write: STORE, content: store({ rename: SCOPED_RENAME, remove: SCOPED_REMOVE }) }, { text: "Built." }], [REPLAYED]],
  "builds nothing": [[REPLAY, { text: "It throws: not built yet." }], [HIDDEN, RESTORED, KEPT, WRITES]],
};

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: SNAPSHOT } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 1 of #3933: WHEN the dry run names the scenario in evals/lean/notesedits THEN the runner finds it and calls no model", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("AC-12281009-1: WHEN the fixture runs against the correct result THEN every check passes: A restored, B renamed, one write each", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-12281009-1: WHEN the fixture runs against a snapshot rollback THEN only AC-notesedits-1-b-kept fails", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, SNAPSHOT), [KEPT]);
});

test("slice 1 of #3933: lean-notesedits-rollback: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
