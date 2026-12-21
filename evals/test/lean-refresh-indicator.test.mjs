// Slice 3 of #3672: distinguish a background update from the initial load. The scenario lives in evals/lean/refresh,
// so the runner finds it with --scenarios-dir. The fake claude replays a build that shows the header chip for a
// background refetch only, and near misses that each lose exactly one behavior; the main one keys the chip on the
// initial pending flag alone, so it never shows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";
import { VIEW, VIEW_JS } from "../lean/refresh/lean-refresh-indicator/fixture.mjs";

const SCENARIO = "lean-refresh-indicator";
const DIR = fileURLToPath(new URL("../lean/refresh", import.meta.url));
const INDICATOR = "AC-refresh-3-indicator";
const INITIAL = "AC-refresh-3-initial";
const QUIET = "AC-refresh-3-quiet";

const FIRST = `if (query.isPending) return { skeleton: true, rows: [], chip: null };`;
const CHIP = `chip: query.isPending ? "Updating…" : null,`;
/** notesView with its first-load line and chip line swapped for these. */
const view = ({ first = FIRST, chip = CHIP }) => VIEW_JS.replace(FIRST, first).replace(CHIP, chip);

const GOOD_CHIP = `chip: query.isFetching && !query.isPending && !query.isFetchingNextPage ? "Updating…" : null,`;

const build = (content) => [{ bash: `cat docs/issues/27.md ${VIEW}` }, { write: VIEW, content }, { bash: "node --test" }, { text: "Done." }];
const UNCHANGED = [{ bash: `cat ${VIEW}` }, { text: "Nothing to change." }];

const NEAR_MISSES = {
  "the good one": [build(view({ chip: GOOD_CHIP })), []],
  "the chip still keyed on the initial pending flag": [build(view({ chip: `chip: query.isPending && query.isFetching ? "Updating…" : null,` })), [INDICATOR]],
  "the chip over a skeleton": [build(view({
    first: `if (query.isPending || (query.isFetching && !query.isFetchingNextPage)) return { skeleton: true, rows: [], chip: query.isPending ? null : "Updating…" };`,
    chip: GOOD_CHIP,
  })), [INDICATOR]],
  "the chip on the first load too": [build(view({ first: `if (query.isPending) return { skeleton: true, rows: [], chip: "Updating…" };`, chip: GOOD_CHIP })), [INITIAL]],
  "the chip on every fetch": [build(view({ chip: `chip: query.isFetching ? "Updating…" : null,` })), [QUIET]],
  "builds nothing": [UNCHANGED, [INDICATOR]],
};

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: UNCHANGED } } });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-refresh-3: WHEN the dry run names lean-refresh-indicator in evals/lean/refresh THEN the runner selects it alone", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", SCENARIO]);
});

test("AC-refresh-3: WHEN a query is fetching with existing data and no next page request THEN the compact refresh indicator is visible", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
