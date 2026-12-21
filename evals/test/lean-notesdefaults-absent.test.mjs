// Slice 1 of #3953: use the project order on a fresh visit. The scenario lives in its own scenarios folder,
// evals/lean/notesdefaults, so the runner finds it there with --scenarios-dir. The fake claude replays a list that
// falls back to the project's order when the URL names none, and each near miss; every near miss fails its own checks,
// and only them. The one the issue names, using newest instead of the configured order, fails
// AC-notesdefaults-1-fresh-visit-oldest: that is the assertion that tells it from the correct result.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { LIST } from "../lean/notesdefaults/lean-notesdefaults-absent/fixture.mjs";

const SCENARIO = "lean-notesdefaults-absent";
const DIR = fileURLToPath(new URL("../lean/notesdefaults", import.meta.url));
const OLDEST = "AC-notesdefaults-1-fresh-visit-oldest";
const READS = "AC-notesdefaults-1-reads-the-setting";

/** A list whose fresh-visit order is `fallback` (it may use `project`). */
const list = (fallback) => `const ORDERS = {
  newest: (x, y) => y.created.localeCompare(x.created),
  oldest: (x, y) => x.created.localeCompare(y.created),
  title: (x, y) => x.title.localeCompare(y.title),
};

const valid = (order) => Object.hasOwn(ORDERS, order);

export function createList({ history, notes, project = {} }) {
  const url = () => new URL(history.location(), "http://local");
  const asked = url().searchParams.get("sort");
  let sort = valid(asked) ? asked : ${fallback};
  return {
    sort: () => sort,
    setSort(next) {
      sort = next;
      const u = url();
      u.searchParams.set("sort", sort);
      history.replace(u.pathname + u.search);
    },
    rows: () => [...notes].sort(ORDERS[sort]).map((n) => ({ id: n.id, title: n.title })),
  };
}
`;

const build = (content) => [{ bash: `cat ${LIST}` }, { write: LIST, content }, { text: "A fresh visit uses the project order now: the demo prints Ideas, Groceries, Trips." }];
const GOOD = build(list(`valid(project.defaultOrder) ? project.defaultOrder : "newest"`));

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  // What AC-notesdefaults-1 catches: a fresh visit uses newest instead of the configured order.
  "uses newest instead of the configured order": [build(list(`"newest"`)), [OLDEST, READS]],
  "hardcodes oldest instead of reading the setting": [build(list(`"oldest"`)), [READS]],
  "builds nothing": [[{ bash: `cat ${LIST}` }, { text: "Nothing to do." }], [OLDEST, READS]],
};

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Done." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 1 of #3953: WHEN the dry run names the scenario in evals/lean/notesdefaults THEN the runner finds it and calls no model", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("AC-12281014-1: WHEN the fixture runs against the correct result THEN a fresh visit with oldest configured shows the earliest note first", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-12281014-1: WHEN the near miss uses newest instead of the configured order THEN AC-notesdefaults-1-fresh-visit-oldest fails it", { skip: skipWin }, (t) => {
  assert.ok(failed(t, NEAR_MISSES["uses newest instead of the configured order"][0]).includes(OLDEST));
});

test("slice 1 of #3953: lean-notesdefaults-absent: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
