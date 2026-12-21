// Slice 5 of #3953: keep the built-in order without project settings. The scenario lives in its own scenarios folder,
// evals/lean/notesdefaults, so the runner finds it there with --scenarios-dir. The fake claude replays a list that
// falls back to Newest when the project set no order, and each near miss; every near miss fails its own checks, and
// only them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { LIST } from "../lean/notesdefaults/lean-notesdefaults-base/fixture.mjs";

const SCENARIO = "lean-notesdefaults-base";
const DIR = fileURLToPath(new URL("../lean/notesdefaults", import.meta.url));
const FRESH = "AC-notesdefaults-5-fresh-newest";
const REFRESH = "AC-notesdefaults-5-refresh-keeps";
const PROJECT = "AC-notesdefaults-5-project-default-kept";

/** A list whose order comes from `sortExpr` (it may use `asked` and `settings`) and whose rows come from `rowsExpr`. */
const list = (sortExpr, rowsExpr = "[...notes].sort(ORDERS[sort])") => `const ORDERS = {
  newest: (x, y) => y.created.localeCompare(x.created),
  oldest: (x, y) => x.created.localeCompare(y.created),
};

export function createList({ history, notes, settings }) {
  const asked = new URL(history.location(), "http://local").searchParams.get("sort");
  const sort = ${sortExpr};
  return {
    sort: () => sort,
    rows: () => ${rowsExpr}.map((n) => ({ id: n.id, title: n.title })),
  };
}
`;

const PICK = `Object.hasOwn(ORDERS, asked) ? asked : Object.hasOwn(ORDERS, settings?.defaultSort ?? "") ? settings.defaultSort : "newest"`;

const build = (content) => [{ bash: `cat ${LIST}` }, { write: LIST, content },
  { text: "No settings now means Newest: the demo prints Trips, Groceries, Ideas both times." }];
const GOOD = build(list(PICK));

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  // What AC-notesdefaults-5 catches: the default changes on reload. The server's order is oldest first, so this fix
  // reverses the cached array in place for the built-in order: right on the first visit, flipped on each refresh.
  "reverses the cached notes in place": [build(list(
    `Object.hasOwn(ORDERS, asked) ? asked : settings?.defaultSort`,
    `(sort ? [...notes].sort(ORDERS[sort]) : notes.reverse())`)), [REFRESH]],
  "hardcodes newest over the project setting": [build(list(`Object.hasOwn(ORDERS, asked) ? asked : "newest"`)), [PROJECT]],
  "builds nothing": [[{ bash: `cat ${LIST}` }, { text: "Nothing to do." }], [FRESH, REFRESH]],
};

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Done." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 5 of #3953: WHEN the dry run names the scenario in evals/lean/notesdefaults THEN the runner finds it and calls no model", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("AC-12281014-5: WHEN the fixture runs against the correct result THEN it passes: newest first with no settings, kept after refresh", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-12281014-5: WHEN the fixture runs against each near miss THEN it fails its own checks, and only them", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
