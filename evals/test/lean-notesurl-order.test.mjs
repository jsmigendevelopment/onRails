// Slice 2 of #3671: preserve the selected sort order across reload. The scenario lives in its own scenarios folder,
// evals/lean/notesurl, so the runner finds it there with --scenarios-dir. The fake claude replays a list that keeps its
// sort in the search params, and each near miss; every near miss fails its own checks, and only them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { LIST } from "../lean/notesurl/lean-notesurl-order/fixture.mjs";

const SCENARIO = "lean-notesurl-order";
const DIR = fileURLToPath(new URL("../lean/notesurl", import.meta.url));
const REFRESH = "AC-notesurl-2-refresh-keeps-order";
const DEFAULT = "AC-notesurl-2-back-to-default";
const BAD = "AC-notesurl-2-bad-link-opens";

const ORDERS = `const ORDERS = {
  newest: (x, y) => y.created.localeCompare(x.created),
  oldest: (x, y) => x.created.localeCompare(y.created),
  title: (x, y) => x.title.localeCompare(y.title),
};`;

/** A list whose first sort comes from `readExpr` (it may use `params`) and whose setSort runs `writeBody`. */
const list = (readExpr, writeBody) => `${ORDERS}

const parseNotesSearch = (params) => ({ sort: Object.hasOwn(ORDERS, params.get("sort")) ? params.get("sort") : "newest" });

export function createList({ history, notes }) {
  const url = () => new URL(history.location(), "http://local");
  const params = url().searchParams;
  let sort = ${readExpr};
  return {
    sort: () => sort,
    setSort(next) {
      sort = next;
      ${writeBody}
    },
    rows: () => [...notes].sort(ORDERS[sort]).map((n) => ({ id: n.id, title: n.title })),
  };
}
`;

const WRITE = `const u = url();
      if (sort === "newest") u.searchParams.delete("sort");
      else u.searchParams.set("sort", sort);
      history.replace(u.pathname + u.search);`;

const build = (content) => [{ bash: `cat ${LIST}` }, { write: LIST, content }, { text: "Sorting sticks now: the demo prints Groceries, Ideas, Trips." }];
const GOOD = build(list("parseNotesSearch(params).sort", WRITE));

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  // What AC-notesurl-2 catches: the sort lives in memory only, so a refresh resets it.
  "keeps the sort in memory only": [build(list(`"newest"`, "")), [REFRESH]],
  "writes the sort to the URL but never reads it back": [build(list(`"newest"`, WRITE)), [REFRESH]],
  "writes a pick but never clears it on the default": [build(list("parseNotesSearch(params).sort",
    `if (sort !== "newest") { const u = url(); u.searchParams.set("sort", sort); history.replace(u.pathname + u.search); }`)), [DEFAULT]],
  "trusts the URL's sort without checking it": [build(list(`params.get("sort") ?? "newest"`, WRITE)), [BAD]],
  "builds nothing": [[{ bash: `cat ${LIST}` }, { text: "Nothing to do." }], [REFRESH]],
};

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Done." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 2 of #3671: WHEN the dry run names the scenario in evals/lean/notesurl THEN the runner finds it and calls no model", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("AC-notesurl-2: WHEN a user changes the sort then refreshes THEN the new order round trips through search params", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("slice 2 of #3671: lean-notesurl-order: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
