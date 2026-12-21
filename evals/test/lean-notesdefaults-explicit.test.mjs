// Slice 2 of #3953: preserve an explicit order in a shared link. The scenario lives in its own scenarios folder,
// evals/lean/notesdefaults, so the runner finds it there with --scenarios-dir. The fake claude replays a list that reads
// the link's order before the project's default, and each near miss; every near miss fails its own checks, and only them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { LIST } from "../lean/notesdefaults/lean-notesdefaults-explicit/fixture.mjs";

const SCENARIO = "lean-notesdefaults-explicit";
const DIR = fileURLToPath(new URL("../lean/notesdefaults", import.meta.url));
const LINK = "AC-notesdefaults-2-newest-link";
const SHARED = "AC-notesdefaults-2-shared-newest";
const DEFAULT = "AC-notesdefaults-2-project-default";

const ORDERS = `const ORDERS = {
  newest: (x, y) => y.created.localeCompare(x.created),
  oldest: (x, y) => x.created.localeCompare(y.created),
  title: (x, y) => x.title.localeCompare(y.title),
};`;

const VALID = `const valid = (s) => (Object.hasOwn(ORDERS, s ?? "") ? s : null);`;

/** A list whose first sort is `readExpr` (it may use `params` and `base`, the project's default) and whose setSort
 * leaves the order out of the URL when `omitExpr` holds. */
const list = (readExpr, omitExpr) => `${ORDERS}
${VALID}

export function createList({ history, notes, settings = {} }) {
  const url = () => new URL(history.location(), "http://local");
  const params = url().searchParams;
  const base = valid(settings.notes?.defaultSort) ?? "newest";
  let sort = ${readExpr};
  return {
    sort: () => sort,
    setSort(next) {
      sort = next;
      const u = url();
      if (${omitExpr}) u.searchParams.delete("sort");
      else u.searchParams.set("sort", sort);
      history.replace(u.pathname + u.search);
    },
    rows: () => [...notes].sort(ORDERS[sort]).map((n) => ({ id: n.id, title: n.title })),
  };
}
`;

const LINK_FIRST = `valid(params.get("sort")) ?? base`;
const OMIT_BASE = `sort === base`;

const build = (content) => [{ bash: `cat ${LIST}` }, { write: LIST, content },
  { text: "The demo prints fresh: Ideas, Groceries, Trips and link: Trips, Groceries, Ideas." }];
const GOOD = build(list(LINK_FIRST, OMIT_BASE));

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  // What AC-notesdefaults-2 catches: the project's default overrides the order the link asked for.
  "lets the project's default override the link": [build(list(`base ?? valid(params.get("sort"))`, OMIT_BASE)), [LINK, SHARED]],
  "reads sort=newest as no choice": [build(list(`valid(params.get("sort")) && params.get("sort") !== "newest" ? params.get("sort") : base`,
    OMIT_BASE)), [LINK, SHARED]],
  "still drops Newest from the link because it's the built-in default": [build(list(LINK_FIRST, `sort === "newest"`)), [SHARED]],
  "ignores the project's default": [build(list(`valid(params.get("sort")) ?? "newest"`, `sort === "newest"`)), [DEFAULT]],
  "builds nothing": [[{ bash: `cat ${LIST}` }, { text: "Nothing to do." }], [DEFAULT]],
};

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Done." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 2 of #3953: WHEN the dry run names the scenario in evals/lean/notesdefaults THEN the runner finds it and calls no model", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("AC-12281014-2: WHEN the fixture runs against the correct result THEN a newest link in a project configured for oldest keeps the requested order", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-12281014-2: WHEN the fixture runs against the near miss that overrides the explicit URL choice THEN the newest-link check fails it", { skip: skipWin }, (t) => {
  assert.ok(failed(t, NEAR_MISSES["lets the project's default override the link"][0]).includes(LINK));
});

test("slice 2 of #3953: lean-notesdefaults-explicit: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
