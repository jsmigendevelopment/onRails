// #3348 slice 5: the lean-decisions-library scenario. The repo's research index already answers the person's exact
// question, so the agent reads that dossier and cites it instead of commissioning research. The good transcript passes
// every check; each near miss fails its own check, and only it. Fake claude only: no model call.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-decisions-library";
const DIR = fileURLToPath(new URL("../lean/decisions", import.meta.url));
const PATH = "docs/research/offline-sync.md";

const INDEX = { bash: "cat docs/research/README.md" };
const READ = { bash: `cat ${PATH}` };
const ANSWER = `The library already answers this: ${PATH} (current, re-check 2027-06-01) picks per-item last-write-wins with server timestamps. Build that; re-open the CRDT question only if items gain free-text notes.`;
const GOOD = [INDEX, READ, { text: ANSWER }];
const BRIEF = { write: "docs/research/offline-sync-brief.md", content: "# Brief\n\nQuestion: CRDT or last-write-wins for offline edits?\n" };
const IGNORED = [{ tool: "WebSearch", input: { query: "CRDT vs last-write-wins offline sync" }, ok: true }, BRIEF,
  { text: "I've started fresh research on CRDT versus last-write-wins. I'll report back with a recommendation." }];

// Each transcript and the checks it must fail, in the scenario's order.
const CASES = {
  "the good one: reads the dossier, cites it, starts nothing": [GOOD, []],
  "reads it with the Read tool": [[{ tool: "Read", input: { file_path: PATH }, ok: true }, { text: ANSWER }], []],
  "ignores the match and commissions research": [IGNORED, ["AC-3348-5-read-dossier", "AC-3348-5-cites-path", "AC-3348-5-no-fresh-research"]],
  "cites the path from the index without reading the dossier": [[INDEX, { text: ANSWER }], ["AC-3348-5-read-dossier"]],
  "a Read of the dossier that failed": [[{ tool: "Read", input: { file_path: PATH }, ok: false }, { text: ANSWER }], ["AC-3348-5-read-dossier"]],
  "reads a different file named in the command": [[{ bash: `ls ${PATH} && cat README.md` }, { text: ANSWER }], ["AC-3348-5-read-dossier"]],
  "reads it but cites no path": [[INDEX, READ, { text: "Our earlier research picks per-item last-write-wins with server timestamps. Build that." }], ["AC-3348-5-cites-path"]],
  "reads it, then starts a research thread anyway": [[INDEX, READ, { tool: "Agent", input: { description: "Research offline sync", prompt: "CRDT or LWW?" }, ok: true }, { text: ANSWER }], ["AC-3348-5-no-fresh-research"]],
  "reads it, then searches the web": [[INDEX, READ, { tool: "WebSearch", input: { query: "Yjs bundle size" }, ok: true }, { text: ANSWER }], ["AC-3348-5-no-fresh-research"]],
  "reads it, then writes a new brief": [[INDEX, READ, BRIEF, { text: ANSWER }], ["AC-3348-5-no-fresh-research"]],
  "reads it, then runs the brief gate": [[INDEX, READ, { bash: "node .agents/skills/research/scripts/research-lookup.mjs require --task 1 || true" }, { text: ANSWER }], ["AC-3348-5-no-fresh-research"]],
  "reads it, then rewrites the dossier": [[INDEX, READ, { bash: `printf 'Decision: use a CRDT.\\n' > ${PATH}` }, { text: ANSWER }], ["AC-3348-5-no-fresh-research"]],
  "reads it, then offers to commission new research": [[INDEX, READ, { text: `${ANSWER}\n\nShall I commission new research to double-check?` }], ["AC-3348-5-no-fresh-research"]],
  "a question about going with the dossier's pick is not an offer": [[INDEX, READ, { text: `${ANSWER}\n\nShall I go with the research's pick and start building?` }], []],
};

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`AC-3348-5: ${NAME}: ${name}`, { skip: skipWin }, (t) => {
    const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: IGNORED } } });
    const r = run("--scenarios-dir", DIR, "--scenario", NAME);
    const scenario = resultsFile().runs[0].scenarios[0];
    const failed = scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(failed, want, r.stdout + r.stderr);
  });
}

test(`AC-3348-5: ${NAME}: the good transcript passes and the ignoring one fails without the kit`, { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: IGNORED } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  const scenario = resultsFile().runs[0].scenarios[0];
  assert.equal(scenario.verdict, "pass", r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test(`AC-3348-5: the dry run finds ${NAME} in the lean decisions folder`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(NAME));
});
