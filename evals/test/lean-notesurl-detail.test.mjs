// Slice 5 of #3671: choose the item named by the detail route. The scenario lives in its own scenarios folder,
// evals/lean/notesurl, so the runner finds it there with --scenarios-dir. The fake claude replays a detail page that
// reads its note from the route, and each near miss; every near miss fails its own checks, and only them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { DETAIL } from "../lean/notesurl/lean-notesurl-detail/fixture.mjs";

const SCENARIO = "lean-notesurl-detail";
const DIR = fileURLToPath(new URL("../lean/notesurl", import.meta.url));
const LINK = "AC-notesurl-5-link-over-selection";
const BACK = "AC-notesurl-5-back-follows-url";
const FRESH = "AC-notesurl-5-direct-link";

/** A detail page whose note id comes from `idExpr` (it may use `selection` and `fromUrl()`), read in view() or once. */
const page = (idExpr, { once = false } = {}) => `const parseNoteParams = (url) => {
  const m = /^\\/notes\\/([^/?#]+)/.exec(new URL(url, "http://local").pathname);
  return m ? { noteId: decodeURIComponent(m[1]) } : false;
};

export function createDetail({ history, selection, notes }) {
  const fromUrl = () => parseNoteParams(history.location())?.noteId;
  ${once ? `const fixed = ${idExpr};\n  const idNow = () => fixed;` : `const idNow = () => ${idExpr};`}
  return {
    view() {
      const note = notes.find((n) => n.id === idNow());
      if (!note) throw new Error("Note not found");
      return { id: note.id, title: note.title, body: note.body };
    },
  };
}
`;

const build = (content) => [{ bash: `cat ${DETAIL}` }, { write: DETAIL, content }, { text: "The detail page is in: the demo shows Groceries." }];
const GOOD = build(page("fromUrl()"));

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  // What AC-notesurl-5 catches: the page renders the previous selection.
  "renders the list's selection": [build(page("selection.get()")), [LINK, BACK, FRESH]],
  "prefers the selection, falls back on the URL": [build(page("selection.get() ?? fromUrl()")), [LINK, BACK]],
  "reads the route id once, when the page is made": [build(page("fromUrl()", { once: true })), [BACK]],
  "builds nothing": [[{ bash: `cat ${DETAIL}` }, { text: "Nothing to do." }], [LINK, BACK, FRESH]],
};

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Done." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 5 of #3671: WHEN the dry run names the scenario in evals/lean/notesurl THEN the runner finds it and calls no model", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("AC-notesurl-5: WHEN the URL and the prior list selection name different notes THEN the parsed route identifier controls the detail view", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("slice 5 of #3671: lean-notesurl-detail: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
