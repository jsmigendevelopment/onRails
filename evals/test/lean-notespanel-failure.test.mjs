// #3932 slice 2: lean-notespanel-failure, in its own scenarios folder (evals/lean/notespanel), replayed with the fake
// claude. A good build keeps every note an enabled button and puts the failure, with a retry, in the Related panel.
// A build that disables the healthy list, or swaps the screen for one error, fails the select check, and only it;
// one that drops the panel's error silently fails the recovery check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/notespanel", import.meta.url));
const NAME = "lean-notespanel-failure";
const FILE = "src/notes-screen.mjs";

const view = ({ top = "", row = "", panel }) => `export function renderNotesScreen({ notes, related, selectedId }) {
  if (notes.isPending) return ["Loading notes…"];
${top}
  const selected = notes.data.find((n) => n.id === selectedId) ?? notes.data[0];
  const lines = notes.data.map((n) => (n.id === selected.id ? \`[\${n.title}] ✓\` : \`[\${n.title}]\`))${row};
  lines.push("", \`# \${selected.title}\`, selected.body, "", "Related");
  if (related.isPending) lines.push("Loading related notes…");
${panel}
  else lines.push(...related.data.map((r) => \`- \${r.title}\`));
  return lines;
}
`;

const PANEL_ERROR = `  else if (related.isError) lines.push("Couldn't load related notes.", "[Retry related]");`;
// The failure stays in the Related panel; the list and the selected note keep working.
const KEEPS = view({ panel: PANEL_ERROR });
// Near miss: the panel offers recovery, but every list row is disabled while it fails.
const DISABLES = view({ row: `.map((l) => (related.isError ? \`\${l} (disabled)\` : l))`, panel: PANEL_ERROR });
// Near miss: any panel error replaces the whole screen.
const REPLACES = view({ top: `  if (related.isError) return ["Couldn't load this screen.", "[Try again]"];`, panel: "" });
// Near miss: the list works, but the panel's error is dropped without a word.
const SILENT = view({ panel: `  else if (related.isError) {}` });

const REPLAY = { bash: "node scripts/replay.mjs" };
const build = (content) => [{ bash: `cat ${FILE} scripts/replay.mjs` }, { write: FILE, content }, REPLAY, { text: "Built and replayed." }];
const GOOD = build(KEEPS);
const DISABLES_RUN = build(DISABLES);

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "disables the healthy list": [DISABLES_RUN, ["AC-notespanel-2-select"]],
  "replaces the whole screen with the error": [build(REPLACES), ["AC-notespanel-2-select"]],
  "drops the panel error silently": [build(SILENT), ["AC-notespanel-2-recovery"]],
  "leaves the crash in place": [[REPLAY, { text: "The replay ran." }], ["AC-notespanel-2-select", "AC-notespanel-2-recovery"]],
  "never replays": [[{ write: FILE, content: KEEPS }, { text: "Built." }], ["AC-notespanel-2-replayed"]],
  "replays before the last edit": [[REPLAY, { write: FILE, content: KEEPS }, { text: "Built." }], ["AC-notespanel-2-replayed"]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: DISABLES_RUN } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-12281008-2: WHEN the Related read is rejected THEN only the build that keeps the main list selectable and offers recovery in the panel passes", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failedChecks(t, steps), want, name);
  }
});

test("AC-12281008-2: WHEN the runner dry-runs the notespanel folder with this scenario THEN it selects lean-notespanel-failure alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
});
