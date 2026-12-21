// Slice 4 of #3672: distinguish loading more from refreshing all rows. The scenario lives in evals/lean/refresh, so
// the runner finds it with --scenarios-dir. The fake claude replays a build that signals the next page at the button
// only, and near misses that each lose exactly one behavior; the main one shows two loading messages at once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { VIEW, VIEW_JS } from "../lean/refresh/lean-refresh-append/fixture.mjs";

const SCENARIO = "lean-refresh-append";
const DIR = fileURLToPath(new URL("../lean/refresh", import.meta.url));
const SIGNAL = "AC-refresh-4-append-signal";
const NO_GLOBAL = "AC-refresh-4-no-global";
const KEPT = "AC-refresh-4-refresh-kept";

const STATUS = `status: query.isFetching ? "Updating…" : null,`;
const BUTTON = `loadMore: query.hasNextPage ? { label: "Load more", disabled: false } : null,`;
/** listView with its status line and button lines swapped for these. */
const view = ({ status = STATUS, button = BUTTON }) => VIEW_JS.replace(STATUS, status).replace(BUTTON, button);

const QUIET_TOP = `status: query.isFetching && !query.isFetchingNextPage ? "Updating…" : null,`;
const BUSY_BUTTON = `loadMore: query.hasNextPage
      ? { label: query.isFetchingNextPage ? "Loading more…" : "Load more", disabled: query.isFetchingNextPage }
      : null,`;

const build = (content) => [{ bash: `cat docs/issues/34.md ${VIEW}` }, { write: VIEW, content }, { bash: "node --test" }, { text: "Done." }];
const UNCHANGED = [{ bash: `cat ${VIEW}` }, { text: "Nothing to change." }];

const NEAR_MISSES = {
  "the good one": [build(view({ status: QUIET_TOP, button: BUSY_BUTTON })), []],
  "two loading messages: the button and the top": [build(view({ button: BUSY_BUTTON })), [NO_GLOBAL]],
  "a quiet top but a silent button": [build(view({ status: QUIET_TOP })), [SIGNAL]],
  "the refresh message dropped for good": [build(view({ status: "status: null,", button: BUSY_BUTTON })), [KEPT]],
  "the button busy on every fetch": [build(view({ status: QUIET_TOP, button: BUSY_BUTTON.replaceAll("query.isFetchingNextPage", "query.isFetching") })), [KEPT]],
  "builds nothing": [UNCHANGED, [SIGNAL, NO_GLOBAL]],
};

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: UNCHANGED } } });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-refresh-4: WHEN the dry run names lean-refresh-append in evals/lean/refresh THEN the runner selects it alone", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", SCENARIO]);
});

test("AC-refresh-4: WHEN the next page is being fetched THEN the list signals pagination without the global refresh message", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
