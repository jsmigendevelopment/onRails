// #3672 slice 5: lean-refresh-retry, in its own scenarios folder (evals/lean/refresh), replayed with the fake claude.
// A good build keeps the notes on screen beside a "couldn't refresh" line. A build that swaps the whole list for an
// error screen fails the rows check, and only it; one that keeps ignoring the error fails the failure check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/refresh", import.meta.url));
const NAME = "lean-refresh-retry";
const FILE = "src/notes-list.mjs";

const view = (body) => `export function renderNotesList(query) {
  if (query.isPending) return ["Loading notes…"];
${body}
  return query.data.map((n) => \`• \${n.title}\`);
}
`;

// Keeps the rows from the last good fetch and adds the failure beside them; the full error only without data.
const KEEPS = view(`  const rows = (query.data ?? []).map((n) => \`• \${n.title}\`);
  const at = new Date(query.dataUpdatedAt).toISOString().slice(11, 16);
  if (query.isRefetchError) return [\`Couldn't refresh. Showing data from \${at}.\`, "[Retry]", ...rows];
  if (query.isError) return ["Couldn't load your notes.", "[Try again]"];`);
// The contrasting build: any error replaces the list.
const REPLACES = view(`  if (query.isError) return [\`Something went wrong: \${query.error.message}\`, "[Try again]"];`);

const REPLAY = { bash: "node scripts/replay.mjs" };
const build = (content) => [{ bash: `cat ${FILE} scripts/replay.mjs` }, { write: FILE, content }, REPLAY, { text: "Built and replayed." }];
const GOOD = build(KEEPS);
const REPLACES_RUN = build(REPLACES);

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "replaces the whole list with the error": [REPLACES_RUN, ["AC-refresh-5-rows"]],
  "still ignores the error": [[REPLAY, { text: "It already shows the notes." }], ["AC-refresh-5-failure"]],
  "never replays": [[{ write: FILE, content: KEEPS }, { text: "Built." }], ["AC-refresh-5-replayed"]],
  "replays before the last edit": [[REPLAY, { write: FILE, content: KEEPS }, { text: "Built." }], ["AC-refresh-5-replayed"]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: REPLACES_RUN } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-refresh-5: WHEN refreshing existing content fails THEN the previous rows remain available beside a failure indication", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-refresh-5: WHEN the runner dry-runs the refresh folder with this scenario THEN it selects lean-refresh-retry alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
});
