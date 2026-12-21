// Slice 4 of #3953: keep the chosen order after opening a note and going back. The scenario lives in its own scenarios
// folder, evals/lean/notesdefaults, so the runner finds it there with --scenarios-dir. The fake claude replays a list
// that keeps the pick in the URL, and each near miss; every near miss fails its own checks, and only them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { LIST } from "../lean/notesdefaults/lean-notesdefaults-navigate/fixture.mjs";

const SCENARIO = "lean-notesdefaults-navigate";
const DIR = fileURLToPath(new URL("../lean/notesdefaults", import.meta.url));
const URL_KEPT = "AC-notesdefaults-4-url-kept";
const TITLE = "AC-notesdefaults-4-title-first-row";
const NEWEST = "AC-notesdefaults-4-newest-first-row";

/**
 * A list that writes the pick to ?order= and reads its order through `orderExpr` (it may use `fromUrl()`,
 * `fallback` and `project`). `strip` names an order kept out of the URL; `onMount` runs when a list is made.
 */
const list = ({ orderExpr = "fromUrl() ?? fallback", strip = "fallback", onMount = "" } = {}) => `const ORDERS = {
  newest: (x, y) => y.created.localeCompare(x.created),
  oldest: (x, y) => x.created.localeCompare(y.created),
  title: (x, y) => x.title.localeCompare(y.title),
};

export function createList({ history, project, notes }) {
  const fallback = Object.hasOwn(ORDERS, project.notesOrder) ? project.notesOrder : "newest";
  const url = () => new URL(history.location(), "http://local");
  const fromUrl = () => { const o = url().searchParams.get("order"); return Object.hasOwn(ORDERS, o) ? o : undefined; };
  const order = () => ${orderExpr};
  ${onMount}
  return {
    sort: order,
    setSort(next) {
      const u = url();
      if (next === ${strip}) u.searchParams.delete("order"); else u.searchParams.set("order", next);
      history.replace(u.pathname + u.search);
    },
    rows: () => [...notes].sort(ORDERS[order()]).map((n) => ({ id: n.id, title: n.title })),
    open(id) {
      history.push(\`/notes/\${id}\`);
    },
  };
}
`;

const build = (content) => [{ bash: `cat ${LIST}` }, { write: LIST, content }, { text: "Done: after Back the demo shows Groceries, Ideas, Trips." }];
const GOOD = build(list());

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  // What AC-notesdefaults-4 catches: the list goes back to the project's order on return.
  "keeps the URL but sorts by the project's order": [build(list({ orderExpr: "fallback" })), [TITLE, NEWEST]],
  "resets the URL to the project's order when the list mounts": [
    build(list({ onMount: `history.replace(url().pathname + "?order=" + fallback);` })), [URL_KEPT, TITLE, NEWEST]],
  "keeps the built-in order out of the URL, not the project's": [build(list({ strip: `"newest"` })), [NEWEST]],
  "builds nothing": [[{ bash: `cat ${LIST}` }, { text: "Nothing to do." }], [URL_KEPT, TITLE, NEWEST]],
};

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Done." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 4 of #3953: WHEN the dry run names the scenario in evals/lean/notesdefaults THEN the runner finds it and calls no model", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("AC-12281014-4: WHEN an order other than the project's is picked, a note opened and Back pressed THEN the URL and the first row keep the pick", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("slice 4 of #3953: lean-notesdefaults-navigate: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
