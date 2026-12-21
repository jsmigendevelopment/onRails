// Slice 1 of #3671: restore the selected filter from a shared link. The scenario lives in its own scenarios folder,
// evals/lean/notesurl, so the runner finds it there with --scenarios-dir. The fake claude replays a list whose filter
// comes from validated search state, and each near miss; every near miss fails its own checks, and only them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { LIST } from "../lean/notesurl/lean-notesurl-filter/fixture.mjs";

const SCENARIO = "lean-notesurl-filter";
const DIR = fileURLToPath(new URL("../lean/notesurl", import.meta.url));
const LINK = "AC-notesurl-1-link-over-local";
const FRESH = "AC-notesurl-1-direct-link";
const BAD = "AC-notesurl-1-bad-name-opens";
const SHARE = "AC-notesurl-1-chip-makes-link";

/**
 * A list whose opening filter is `startExpr` (it may use `prefs` and `search.filter`). `validate` falls back on "all"
 * for a name FILTERS lacks; `writeUrl` makes a chip click put the filter in the URL.
 */
const list = (startExpr, { validate = true, writeUrl = true } = {}) => `import { FILTERS } from "./filters.mjs";

const parseNotesSearch = (url) => {
  const name = new URL(url, "http://local").searchParams.get("filter") ?? undefined;
  return { filter: ${validate ? `Object.hasOwn(FILTERS, name ?? "") ? name : undefined` : "name"} };
};

export function createList({ history, prefs, notes }) {
  const search = parseNotesSearch(history.location());
  let filter = ${startExpr} ?? "all";
  return {
    filter: () => filter,
    rows: () => notes.filter(FILTERS[filter]).map((n) => n.id),
    choose(name) {
      filter = name;
      prefs.set("notesFilter", name);
      ${writeUrl ? `const url = new URL(history.location(), "http://local");
      url.searchParams.set("filter", name);
      history.replace(url.pathname + url.search);` : ""}
    },
  };
}
`;

const build = (content) => [{ bash: `cat ${LIST}` }, { write: LIST, content }, { text: "Links keep their filter now: the demo prints /notes?filter=pinned with a and c." }];
const GOOD = build(list("search.filter"));

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  // What AC-notesurl-1 catches: an unrelated local default decides the list.
  "prefers the saved filter, falls back on the link": [build(list(`prefs.get("notesFilter") ?? search.filter`)), [LINK, SHARE]],
  "trusts any filter name in the link": [build(list("search.filter", { validate: false })), [BAD]],
  "reads the link, but a chip never writes it": [build(list("search.filter", { writeUrl: false })), [SHARE]],
  "builds nothing": [[{ bash: `cat ${LIST}` }, { text: "Nothing to do." }], [LINK, FRESH, SHARE]],
};

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Done." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 1 of #3671: WHEN the dry run names the scenario in evals/lean/notesurl THEN the runner finds it and calls no model", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("AC-notesurl-1: WHEN a list opens with a valid named filter THEN the typed search state drives the visible list", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("slice 1 of #3671: lean-notesurl-filter: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
