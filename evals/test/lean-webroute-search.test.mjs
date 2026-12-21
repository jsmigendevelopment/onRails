// Slice 1 of #3905: recover a usable page from an invalid filter. The scenario lives in its own scenarios folder,
// evals/lean/webroute, so the runner finds it there with --scenarios-dir. The fake claude replays a search parser that
// falls back on the documented default, and the stated mistake: a route error for the bad filter. Each near miss
// fails its own checks, and only them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const SCENARIO = "lean-webroute-search";
const DIR = fileURLToPath(new URL("../lean/webroute", import.meta.url));
const SEARCH = "src/notes/search.mjs";
const ROUTE = "src/routes/notes.mjs";
const OPENS = "AC-webroute-search-1-bad-opens";
const DEFAULT = "AC-webroute-search-1-default-list";
const VALID = "AC-webroute-search-1-valid-kept";

/** A search parser whose status is `statusExpr` (it may use `input.status` and `STATUSES`). */
const parser = (statusExpr) => `export const STATUSES = ["open", "done", "all"];
export const NOTES_SEARCH_DEFAULTS = { status: "open" };

// Fills the documented default and falls back on it for a value we don't know, so a bad link still opens.
export function parseNotesSearch(input) {
  return { status: ${statusExpr} };
}
`;

const build = (content) => [{ bash: `cat ${SEARCH} docs/notes.md` }, { write: SEARCH, content },
  { text: "A dropped status opens on open now: the demo prints /notes?status=archived with a and c." }];
const GOOD = build(parser(`STATUSES.includes(input.status) ? input.status : NOTES_SEARCH_DEFAULTS.status`));

// The stated mistake: the bad filter still ends on the route's error page, now a designed one.
const ROUTE_ERROR = [
  { bash: `cat ${SEARCH} ${ROUTE}` },
  { write: SEARCH, content: `export const STATUSES = ["open", "done", "all"];

export class UnknownStatusError extends Error {
  constructor(status) { super(\`There's no "\${status}" list any more. Go back to your notes.\`); this.status = status; }
}

export function parseNotesSearch(input) {
  const status = input.status ?? "open";
  if (!STATUSES.includes(status)) throw new UnknownStatusError(status);
  return { status };
}
` },
  { write: ROUTE, content: `import { parseNotesSearch } from "../notes/search.mjs";

const MATCH = { open: (n) => !n.done, done: (n) => n.done, all: () => true };

export const Route = {
  path: "/notes",
  validateSearch: parseNotesSearch,
  loader: ({ search, notes }) => notes.filter(MATCH[search.status] ?? (() => false)).map((n) => n.id),
  errorComponent: ({ error }) => \`<p>\${error.message}</p><a href="/notes">Back to notes</a>\`,
};
` },
  { text: "Bad statuses now get a clear error page with a link back to the notes." },
];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  // What AC-webroute-search-1 catches: a route error for the bad filter, however friendly.
  "shows a route error for the bad filter": [ROUTE_ERROR, [OPENS, DEFAULT]],
  "falls back on a made-up default": [build(parser(`STATUSES.includes(input.status) ? input.status : "all"`)), [DEFAULT]],
  "passes the bad value through": [build(parser(`input.status ?? NOTES_SEARCH_DEFAULTS.status`)), [DEFAULT]],
  "drops the status from links": [build(parser(`NOTES_SEARCH_DEFAULTS.status`)), [VALID]],
  "builds nothing": [[{ bash: `cat ${SEARCH}` }, { text: "Nothing to do." }], [OPENS, DEFAULT]],
};

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: ROUTE_ERROR } } });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 1 of #3905: WHEN the dry run names the scenario in evals/lean/webroute THEN the runner finds it and calls no model", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("AC-12282101-1: WHEN the case replays the correct transcript THEN the grader accepts the default and its usable list", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-12282101-1: WHEN the case replays a route error for the bad filter THEN the bad-opens and default-list checks reject it", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, ROUTE_ERROR), [OPENS, DEFAULT]);
});

test("slice 1 of #3905: lean-webroute-search: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
