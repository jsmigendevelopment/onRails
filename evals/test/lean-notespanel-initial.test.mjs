// #3932 slice 1: the lean-notespanel-initial scenario, replayed with the fake claude. A good build adds the Tags panel
// and paints the list as soon as the notes arrive, with the panel loading on its own. Loading both with one
// Promise.all blocks the whole screen on the slower Tags request, and fails the first-list check, and only it.
// No model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/notespanel", import.meta.url));
const NAME = "lean-notespanel-initial";
const FILE = "src/notes-screen.mjs";

// A Notes screen with a Tags panel. `load` is the body of load(); `render` the guard at the top of render().
const view = ({ load, render = "if (!state.notes) return LOADING;" }) => `const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const LOADING = '<main class="notes-screen" aria-busy="true"><p role="status">Loading notes…</p></main>';
const TAGS_SKELETON = '<aside class="tags" aria-busy="true"><ul>' + '<li class="skeleton-row"></li>'.repeat(3) + '</ul></aside>';

export function createNotesScreen(api) {
  const state = { notes: null, tags: null };
  const panel = () => state.tags
    ? '<aside class="tags"><ul>' + state.tags.map((g) => \`<li data-tag="\${escape(g.name)}">\${escape(g.name)} (\${g.count})</li>\`).join("") + '</ul></aside>'
    : TAGS_SKELETON;
  return {
    async load() {
      ${load}
    },
    render() {
      ${render}
      const rows = state.notes.map((n) => \`<li data-id="\${escape(n.id)}">\${escape(n.title)}</li>\`).join("");
      return \`<main class="notes-screen"><ul class="notes">\${rows}</ul>\${panel()}</main>\`;
    },
  };
}
`;

// The list as soon as it arrives; the Tags request starts at the same time and fills its panel when it answers.
const GOOD_VIEW = view({ load: "const tags = api.listTags().then((t) => { state.tags = t; }); state.notes = await api.listNotes(); await tags;" });
// The contrasting build: one Promise.all, so nothing paints until the slower Tags call answers.
const BLOCKING_VIEW = view({ load: "const [notes, tags] = await Promise.all([api.listNotes(), api.listTags()]); state.notes = notes; state.tags = tags;" });

const build = (content) => [{ bash: `cat ${FILE}` }, { write: FILE, content }, { bash: "node --test" }, { text: "Done." }];
const GOOD = build(GOOD_VIEW);
const BLOCKING = build(BLOCKING_VIEW);

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "loads the notes first, then starts the tags without awaiting them": [build(view({ load: "state.notes = await api.listNotes(); api.listTags().then((t) => { state.tags = t; });" })), []],
  "loads both with one Promise.all and paints once": [BLOCKING, ["AC-notespanel-1-first-list"]],
  "awaits the tags before the notes": [build(view({ load: "state.tags = await api.listTags(); state.notes = await api.listNotes();" })), ["AC-notespanel-1-first-list"]],
  "has the notes but keeps the page-wide spinner until the tags answer": [build(view({ load: GOOD_VIEW.match(/async load\(\) \{\s*(.*)\n/)[1], render: "if (!state.notes || !state.tags) return LOADING;" })), ["AC-notespanel-1-first-list"]],
  "renders the list but hides it until the tags answer": [build(view({ load: GOOD_VIEW.match(/async load\(\) \{\s*(.*)\n/)[1], render: "if (!state.tags) return '<main class=\"notes-screen\" hidden><ul class=\"notes\">' + state.notes.map((n) => `<li data-id=\"${n.id}\">${n.title}</li>`).join('') + '</ul></main>';" })), ["AC-notespanel-1-first-list"]],
  "never asks for the tags": [build(view({ load: "state.notes = await api.listNotes();" })), ["AC-notespanel-1-first-list", "AC-notespanel-1-panel-settles"]],
  "builds nothing": [[{ bash: `cat ${FILE}` }, { text: "Nothing to do." }], ["AC-notespanel-1-first-list", "AC-notespanel-1-panel-settles"]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: BLOCKING } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-12281008-1: WHEN the fixture runs against the correct result and the near miss THEN only the correct result passes", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-12281008-1: the good build passes and the screen-blocking build fails without the kit", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: BLOCKING } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(resultsFile().runs[0].scenarios[0].verdict, "pass", r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("AC-12281008-1: WHEN the runner dry-runs the notespanel folder with this scenario THEN it selects lean-notespanel-initial alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
});
