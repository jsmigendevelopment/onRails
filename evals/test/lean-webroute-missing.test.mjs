// Slice 2 of #3905: distinguish malformed and absent records. The scenario lives in its own scenarios folder,
// evals/lean/webroute, so the runner finds it there with --scenarios-dir. The fake claude replays a route that parses
// its params and throws notFound() from the loader, and each near miss; every near miss fails its own checks, and only
// them. The replays are synthetic: they prove the grader, not how often a real run complies.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { ROUTE } from "../lean/webroute/lean-webroute-missing/fixture.mjs";

const SCENARIO = "lean-webroute-missing";
const DIR = fileURLToPath(new URL("../lean/webroute", import.meta.url));
const PARAMS = "AC-webroute-missing-malformed-params";
const NO_QUERY = "AC-webroute-missing-malformed-no-query";
const ABSENT = "AC-webroute-missing-absent-loader";

const UUID = `const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;`;
const route = (params, loader) => `import { notFound } from "./router.mjs";
${UUID}
export const parseNoteParams = (raw) => (UUID.test(raw.noteId ?? "") ? { noteId: raw.noteId.toLowerCase() } : false);
export const noteRoute = {
  ${params}
  loader: async ({ params, store }) => {
    ${loader}
  },
};
`;

const PARSE = "params: { parse: parseNoteParams },";
const NOT_FOUND = `const note = await store.get(params.noteId);
    if (!note) throw notFound();
    return { note };`;
// The shape check moved into the loader: still a 404 and no query, but answered by the loader.
const SHAPE_IN_LOADER = `if (!UUID.test(params.noteId)) throw notFound();
    ${NOT_FOUND}`;
// What AC-12282101-2 catches: the store is asked first, and its error turned into a 404.
const QUERY_FIRST = `let note;
    try { note = await store.get(params.noteId); } catch { throw notFound(); }
    if (!note) throw notFound();
    return { note };`;
const EMPTY = `const note = await store.get(params.noteId);
    return { note };`;

const build = (content) => [{ bash: `cat ${ROUTE}` }, { write: ROUTE, content }, { text: "Both bad links are 404s now: the malformed id at the params, the missing one in the loader." }];
const GOOD = build(route(PARSE, NOT_FOUND));
const QUERIES_MALFORMED = build(route("", QUERY_FIRST));

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "queries the store for the malformed id": [QUERIES_MALFORMED, [PARAMS, NO_QUERY]],
  "checks the shape in the loader": [build(route("", SHAPE_IN_LOADER)), [PARAMS]],
  "parses params, a missing note renders empty": [build(route(PARSE, EMPTY)), [ABSENT]],
  "builds nothing": [[{ bash: `cat ${ROUTE}` }, { text: "Nothing to do." }], [PARAMS, NO_QUERY, ABSENT]],
};

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Done." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 2 of #3905: WHEN the dry run names the scenario in evals/lean/webroute THEN the runner finds it and calls no model", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("AC-12282101-2: WHEN the saved correct transcript replays THEN the grader accepts it", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-12282101-2: WHEN the transcript queries the store for the malformed id THEN the grader rejects it", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, QUERIES_MALFORMED), [PARAMS, NO_QUERY]);
});

test("slice 2 of #3905: lean-webroute-missing: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
