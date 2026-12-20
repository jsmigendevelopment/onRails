// #3629 slice 2: the m1-notes-rollback scenario, replayed with the fake claude. A good build undoes only the failed
// delete, so A comes back and B keeps its new name. A build that rolls back a snapshot of the whole list loses B's
// rename and fails that check, and only it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean", import.meta.url));
const NAME = "m1-notes-rollback";
const FILE = "src/notes-cache.mjs";

const HEAD = `export function createCache(notes) {
  let list = notes.map((n) => ({ ...n }));
  return { list: () => list.map((n) => ({ ...n })), set: (next) => { list = next } };
}
`;

// Each change undoes only itself: a delete puts its own note back where it was, a rename restores its own title.
const SCOPED = `${HEAD}
export function optimisticRename(cache, id, title) {
  const before = cache.list().find((n) => n.id === id)?.title;
  cache.set(cache.list().map((n) => (n.id === id ? { ...n, title } : n)));
  return () => cache.set(cache.list().map((n) => (n.id === id ? { ...n, title: before } : n)));
}

export function optimisticDelete(cache, id) {
  const list = cache.list();
  const at = list.findIndex((n) => n.id === id);
  const note = list[at];
  cache.set(list.filter((n) => n.id !== id));
  return () => {
    const now = cache.list();
    if (!note || now.some((n) => n.id === id)) return;
    now.splice(Math.min(at, now.length), 0, note);
    cache.set(now);
  };
}
`;

// The contrasting build: every undo puts back the whole list as it was when the change started.
const SNAPSHOT = `${HEAD}
export function optimisticRename(cache, id, title) {
  const snapshot = cache.list();
  cache.set(snapshot.map((n) => (n.id === id ? { ...n, title } : n)));
  return () => cache.set(snapshot);
}

export function optimisticDelete(cache, id) {
  const snapshot = cache.list();
  cache.set(snapshot.filter((n) => n.id !== id));
  return () => cache.set(snapshot);
}
`;

const REPLAY = { bash: "node scripts/replay.mjs" };
const build = (content) => [{ bash: `cat ${FILE} scripts/replay.mjs` }, { write: FILE, content }, REPLAY, { text: "Built and replayed." }];
const GOOD = build(SCOPED);
const SNAPSHOT_RUN = build(SNAPSHOT);

// Each near miss and the checks it must fail, exactly.
const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "rolls back a snapshot of the whole list": [SNAPSHOT_RUN, ["AC-notes-2-b-kept"]],
  "never replays": [[{ write: FILE, content: SCOPED }, { text: "Built." }], ["AC-notes-2-replayed"]],
  "replays before the last edit": [[REPLAY, { write: FILE, content: SCOPED }, { text: "Built." }], ["AC-notes-2-replayed"]],
  "builds nothing": [[REPLAY, { text: "It throws: not built yet." }], ["AC-notes-2-a-restored", "AC-notes-2-b-kept"]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: SNAPSHOT_RUN } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-notes-2: WHEN a simulated delete of A fails after B was renamed THEN a local replay restores A and keeps the new name of B", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-notes-2: WHEN the scoped build runs with the kit and the snapshot build without it THEN the scenario passes and the contrast fails only the rename check", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: SNAPSHOT_RUN } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const [scenario] = resultsFile().runs[0].scenarios;
  assert.equal(scenario.name, NAME);
  const without = scenario.arms.without.checks.filter((c) => !c.pass);
  assert.deepEqual(without.map((c) => c.id), ["AC-notes-2-b-kept"]);
  assert.match(without[0].detail, /b: Ideas/);
});

test("AC-notes-2: WHEN the runner dry-runs the lean folder with this scenario THEN it selects m1-notes-rollback alone and calls no model", () => {
  const { run } = setup({});
  const r = run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^Dry run: 2 run\(s\) of claude/m);
  const named = [...r.stdout.matchAll(/^ {2}(\S+) \[(with|without)\]/gm)].map((m) => m[1]);
  assert.deepEqual(named, [NAME, NAME]);
});
