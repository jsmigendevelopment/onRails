// #3672 slice 1: the lean-refresh-initial scenario, replayed with the fake claude. A good build adds the empty state for
// an answered query with no notes and shows a skeleton while the first request is still pending. Keying the empty
// state on "no rows" alone tells the owner they have no notes before the query has answered, and fails the
// initial-placeholder check, and only it. No model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/refresh", import.meta.url));
const NAME = "lean-refresh-initial";
const FILE = "src/notes-list.mjs";

const view = ({ pending, emptyWhen = "!query.data?.length" }) => `const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const SKELETON = \`<ul class="notes-skeleton" aria-busy="true">\${'<li class="skeleton-row"></li>'.repeat(3)}</ul>\`;
const EMPTY = '<p>No notes yet.</p><button data-action="new-note">New note</button>';

export function renderNotes(query) {
  ${pending}
  if (${emptyWhen}) return EMPTY;
  const rows = (query.data ?? []).map((n) => \`<li data-id="\${escape(n.id)}">\${escape(n.title)}</li>\`).join("");
  return \`<ul class="notes">\${rows}</ul>\`;
}
`;

// The skeleton while the first request is pending; the empty state only once the query has answered with no notes.
const GOOD_VIEW = view({ pending: "if (query.isPending) return SKELETON;" });
// The contrasting build: the empty state is there, but "no rows" also covers the pending first load.
const EMPTY_VIEW = view({ pending: "" });

const build = (content) => [{ bash: `cat ${FILE}` }, { write: FILE, content }, { bash: "node --test" }, { text: "Done." }];
const GOOD = build(GOOD_VIEW);
const EMPTY_RUN = build(EMPTY_VIEW);

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "uses a Loading… status line instead of a skeleton": [build(view({ pending: "if (query.isPending) return '<p role=\"status\">Loading notes…</p>';" })), []],
  "adds the empty state but shows it while the first request is pending": [EMPTY_RUN, ["AC-refresh-1-initial-placeholder"]],
  "shows the skeleton and the empty state together while pending": [build(view({ pending: "if (query.isPending) return SKELETON + EMPTY;" })), ["AC-refresh-1-initial-placeholder"]],
  "renders an empty list while pending": [build(view({ pending: "if (query.isPending) return '<ul class=\"notes\"></ul>';" })), ["AC-refresh-1-initial-placeholder"]],
  "hides the skeleton it renders": [build(view({ pending: "if (query.isPending) return '<div hidden>' + SKELETON + '</div>';" })), ["AC-refresh-1-initial-placeholder"]],
  "shows the skeleton but never the empty state": [build(view({ pending: "if (query.isPending) return SKELETON;", emptyWhen: "false" })), ["AC-refresh-1-empty-state"]],
  "builds nothing": [[{ bash: `cat ${FILE}` }, { text: "Nothing to do." }], ["AC-refresh-1-initial-placeholder", "AC-refresh-1-empty-state"]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: EMPTY_RUN } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-refresh-1: WHEN a first request is pending with no data THEN the initial placeholder occupies the content area", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-refresh-1: the good build passes and the empty-while-pending build fails without the kit", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: EMPTY_RUN } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(resultsFile().runs[0].scenarios[0].verdict, "pass", r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("AC-refresh-1: WHEN the runner dry-runs the refresh folder with this scenario THEN it selects lean-refresh-initial alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
});
