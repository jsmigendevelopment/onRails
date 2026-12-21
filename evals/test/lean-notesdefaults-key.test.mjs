// Slice 3 of #3953: separate cached lists by effective order. The scenario lives in its own scenarios folder,
// evals/lean/notesdefaults, so the runner finds it there with --scenarios-dir. The fake claude replays a list keyed by
// its effective order, and each near miss; every near miss fails its own checks, and only them. The one the issue
// names, reusing the opposite ordering, is "keys by the list name only": AC-notesdefaults-3-opposite-first-rows is the
// assertion that tells it from the good one (the second list comes back oldest first).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { LIST } from "../lean/notesdefaults/lean-notesdefaults-key/fixture.mjs";

const SCENARIO = "lean-notesdefaults-key";
const DIR = fileURLToPath(new URL("../lean/notesdefaults", import.meta.url));
const ENTRIES = "AC-notesdefaults-3-distinct-entries";
const ROWS = "AC-notesdefaults-3-opposite-first-rows";
const SHARED = "AC-notesdefaults-3-default-shares-entry";

/** A loadNotes whose cache call is `body` (it may use sort, search and listNotes). */
const list = (body) => `import { listNotes } from "./server.mjs";

const SORTS = ["newest", "oldest"];

export function loadNotes({ cache, search, settings }) {
  const sort = SORTS.includes(search.sort) ? search.sort : settings.defaultSort;
  ${body}
}
`;

const build = (content) => [{ bash: `cat ${LIST}` }, { write: LIST, content }, { text: "The demo prints oldest first row: Ideas | newest first row: Trips, with one cache entry per order." }];
const GOOD = build(list(`return cache.fetch(["notes", { sort }], () => listNotes({ sort }));`));

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  // What AC-12281014-3 catches: one key for both orders, so newest is served the cached oldest rows.
  "keys by the list name only": [[{ bash: `cat ${LIST}` }, { text: "Looks right to me." }], [ENTRIES, ROWS]],
  "skips the cache": [build(list(`return listNotes({ sort });`)), [ENTRIES, SHARED]],
  "keys by the URL's raw sort, not the effective one": [build(list(`return cache.fetch(["notes", { sort: search.sort ?? null }], () => listNotes({ sort }));`)), [SHARED]],
  "keys every load apart": [build(list(`return cache.fetch(["notes", { sort, at: Math.random() }], () => listNotes({ sort }));`)), [SHARED]],
};

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Done." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 3 of #3953: WHEN the dry run names the scenario in evals/lean/notesdefaults THEN the runner finds it and calls no model", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("AC-12281014-3: WHEN ascending then descending load in the same fixture THEN the cache entries are distinct and the first rows opposite", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-12281014-3: WHEN the near miss reuses the opposite ordering THEN only the opposite-rows and entries checks fail", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, NEAR_MISSES["keys by the list name only"][0]), [ENTRIES, ROWS]);
});

test("slice 3 of #3953: lean-notesdefaults-key: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
