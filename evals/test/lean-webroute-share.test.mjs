// Slice 3 of #3905: keep a filtered list shareable. The scenario lives in its own scenarios folder,
// evals/lean/webroute, so the runner finds it there with --scenarios-dir. The fake claude replays a list that keeps its
// order in search and leaves the default page out, then the stated mistake (the order only in component state) and
// two near misses; each fails its own checks, and only them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { LIST } from "../lean/webroute/lean-webroute-share/fixture.mjs";

const SCENARIO = "lean-webroute-share";
const DIR = fileURLToPath(new URL("../lean/webroute", import.meta.url));
const ORDER = "AC-webroute-share-order-in-search";
const DEFAULT_PAGE = "AC-webroute-share-default-page-omitted";
const SECOND_PAGE = "AC-webroute-share-second-page-kept";

const HEAD = `const ORDERS = {
  newest: (x, y) => y.created.localeCompare(x.created),
  oldest: (x, y) => x.created.localeCompare(y.created),
  title: (x, y) => x.title.localeCompare(y.title),
};
const PAGE_SIZE = 2;

const parseNotesSearch = (params) => {
  const page = Number(params.get("page"));
  return {
    sort: Object.hasOwn(ORDERS, params.get("sort")) ? params.get("sort") : "newest",
    page: Number.isInteger(page) && page > 0 ? page : 1,
  };
};`;

/** A list whose first sort and page come from `read` (it may use `params`) and whose picks call `write()`. */
const list = ({ sort, page, write }) => `${HEAD}

export function createList({ history, notes }) {
  const url = () => new URL(history.location(), "http://local");
  const params = url().searchParams;
  let sort = ${sort};
  let page = ${page};
  const write = () => {
    ${write}
  };
  return {
    sort: () => sort,
    page: () => page,
    setSort(next) { sort = next; page = 1; write(); },
    setPage(next) { page = next; write(); },
    rows: () => [...notes].sort(ORDERS[sort]).slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
      .map((n) => ({ id: n.id, title: n.title })),
  };
}
`;

const SET_SORT = `if (sort === "newest") u.searchParams.delete("sort"); else u.searchParams.set("sort", sort);`;
const SET_PAGE = `if (page === 1) u.searchParams.delete("page"); else u.searchParams.set("page", String(page));`;
const writing = (...parts) => `const u = url();
    ${parts.join("\n    ")}
    history.replace(u.pathname + u.search);`;
const FROM_URL = { sort: "parseNotesSearch(params).sort", page: "parseNotesSearch(params).page" };

const build = (content) => [{ bash: `cat ${LIST}` }, { write: LIST, content },
  { text: "Links keep the order now: the demo prints /notes?sort=title Groceries, Ideas." }];
const GOOD = build(list({ ...FROM_URL, write: writing(SET_SORT, SET_PAGE) }));

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  // The stated mistake: the order lives only in component state, so a shared link opens on Newest. The page is in the
  // URL, so only the order is lost; every check that reads rows in title order fails with it.
  "keeps the order only in component state": [build(list({ sort: `"newest"`, page: FROM_URL.page, write: writing(SET_PAGE) })),
    [ORDER, DEFAULT_PAGE, SECOND_PAGE]],
  "writes the default page into the link": [build(list({ ...FROM_URL,
    write: writing(SET_SORT, `u.searchParams.set("page", String(page));`) })), [DEFAULT_PAGE]],
  "keeps the order in search but the page only in state": [build(list({ sort: FROM_URL.sort, page: "1", write: writing(SET_SORT) })),
    [SECOND_PAGE]],
  "builds nothing": [[{ bash: `cat ${LIST}` }, { text: "Nothing to do." }], [ORDER, DEFAULT_PAGE, SECOND_PAGE]],
};

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Done." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 3 of #3905: WHEN the dry run names the scenario in evals/lean/webroute THEN the runner finds it and calls no model", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("AC-12282101-3: WHEN the correct transcript runs THEN the grader accepts it: order in search, default page omitted", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-12282101-3: WHEN the order is stored only in component state THEN the order-in-search check rejects it", { skip: skipWin }, (t) => {
  assert.ok(failed(t, NEAR_MISSES["keeps the order only in component state"][0]).includes(ORDER));
});

test("slice 3 of #3905: lean-webroute-share: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
