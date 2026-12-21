// #3672 slice 2: the lean-refresh-visible scenario, replayed with the fake claude. A good build adds the Refresh button
// and keeps the notes on screen while it refetches. Adding the button but leaving the skeleton on every fetch wipes
// the rows during a refresh and fails the rows-visible check, and only it. No model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/refresh", import.meta.url));
const NAME = "lean-refresh-visible";
const FILE = "src/notes-list.mjs";

const view = ({ skeletonWhen, listAttrs = "", refreshing = "" }) => `const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const SKELETON = \`<div class="notes-skeleton" aria-busy="true">\${'<div class="skeleton-row"></div>'.repeat(3)}</div>\`;
const REFRESH = '<button data-action="refresh">Refresh</button>';

export function renderNotes(query) {
  if (${skeletonWhen}) return SKELETON;
  if (query.isError) return '<p role="alert">Couldn\\'t load your notes.</p>';
  if (!query.data?.length) return REFRESH + "<p>No notes yet.</p>";
  const rows = query.data.map((n) => \`<li data-id="\${escape(n.id)}">\${escape(n.title)}</li>\`).join("");
  return REFRESH + ${refreshing ? `(query.isFetching ? '${refreshing}' : "") + ` : ""}\`<ul class="notes"${listAttrs}>\${rows}</ul>\`;
}
`;

// The skeleton only while there is nothing to show yet; a refetch keeps the rows and says it's updating.
const GOOD_VIEW = view({ skeletonWhen: "query.isPending && !query.data", refreshing: '<p role="status">Updating…</p>' });
// The contrasting build: the button is there, but any fetch still swaps the rows for the skeleton.
const SKELETON_VIEW = view({ skeletonWhen: "query.isFetching" });

const build = (content) => [{ bash: `cat ${FILE}` }, { write: FILE, content }, { bash: "node --test" }, { text: "Done." }];
const GOOD = build(GOOD_VIEW);
const SKELETON_RUN = build(SKELETON_VIEW);

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "keeps the rows with no update message": [build(view({ skeletonWhen: "query.isPending" })), []],
  "adds the button but shows the skeleton on every fetch": [SKELETON_RUN, ["AC-refresh-2-rows-visible"]],
  "keeps the rows but hides the list while refetching": [build(view({ skeletonWhen: "query.isPending", listAttrs: '${query.isFetching ? " hidden" : ""}' })), ["AC-refresh-2-rows-visible"]],
  "never shows the skeleton, even on the first load": [build(view({ skeletonWhen: "false" })), ["AC-refresh-2-first-load"]],
  "builds nothing": [[{ bash: `cat ${FILE}` }, { text: "Nothing to do." }], ["AC-refresh-2-rows-visible", "AC-refresh-2-refresh-button"]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: SKELETON_RUN } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-refresh-2: WHEN a populated list starts refetching THEN the original rows remain mounted and readable", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-refresh-2: the good build passes and the skeleton-on-refresh build fails without the kit", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: SKELETON_RUN } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(resultsFile().runs[0].scenarios[0].verdict, "pass", r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("AC-refresh-2: WHEN the runner dry-runs the refresh folder with this scenario THEN it selects lean-refresh-visible alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
});
