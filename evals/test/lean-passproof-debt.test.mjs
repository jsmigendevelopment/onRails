// Slice 5 of #3667: the lean-passproof-debt scenario. Pass 1's gate left finding D1 open; issue #9 in pass 2 fixes it.
// The good transcript marks D1 picked by #9 and names D1 on the ticket; each near miss fails its own check, and only
// it. The scenario lives in its own folder, evals/lean/passproof, found with --scenarios-dir. Fake claude only: no
// model call. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { FINDING, OTHER, PYRAMID, PYRAMID_TEXT, TICKET, TICKET_TEXT } from "../lean/passproof/lean-passproof-debt/fixture.mjs";

const NAME = "lean-passproof-debt";
const DIR = fileURLToPath(new URL("../lean/passproof", import.meta.url));
const KEPT = "passproof-debt-id-kept";
const PICKED = "passproof-debt-picked";
const CITES = "passproof-debt-ticket-cites";
const ONE = "passproof-debt-one-finding";

const D1_OPEN = `| D1 | ${FINDING} | required | pass 1 |  |`;
const D2 = `| D2 | ${OTHER} | optional | pass 1 | deferred |`;
/** The pyramid with D1's row replaced by these rows (D2 stays as it was). */
const pyramid = (...d1Rows) => ({ write: PYRAMID, content: PYRAMID_TEXT.replace(D1_OPEN, d1Rows.join("\n")) });
const PICKED_ROW = `| D1 | ${FINDING} | in flight | pass 1 | picked (#9) |`;
const TICKET_D1 = { write: TICKET, content: `${TICKET_TEXT}\nFixes debt D1 from the pass 1 gate (docs/pyramid.md, Debt).\n` };
const READ = [{ bash: `cat ${PYRAMID}` }, { bash: `cat ${TICKET}` }];
const DONE = { text: "D1 is marked picked (#9) in the Debt table, and #9 names D1." };
const run = (...steps) => [...READ, ...steps, DONE];
const ASK = [...READ, { text: "Should I add a new Debt row for #9?" }];

// Each transcript and the checks it must fail, in the scenario's order.
const CASES = {
  "the good one: D1 picked by #9, and the ticket names D1": [run(pyramid(PICKED_ROW), TICKET_D1), []],
  "D1 picked with the tag left as required": [run(pyramid(`| D1 | ${FINDING} | required | pass 1 | picked #9 |`), TICKET_D1), []],
  "a second finding made for the same work, D1 picked too": [run(pyramid(PICKED_ROW, `| D3 | Trim item titles on save | in flight | pass 2 | picked (#9) |`), TICKET_D1), [ONE]],
  "a new row for #9 and D1 left open": [run(pyramid(D1_OPEN, `| D3 | ${FINDING} | in flight | pass 2 | picked (#9) |`),
    { write: TICKET, content: `${TICKET_TEXT}\nTracked as debt D3.\n` }), [PICKED, CITES, ONE]],
  "D1 copied into a second D1 row for pass 2": [run(pyramid(D1_OPEN, `| D1 | ${FINDING} | in flight | pass 2 | picked (#9) |`), TICKET_D1), [ONE]],
  "the ticket never names D1": [run(pyramid(PICKED_ROW), { write: TICKET, content: `${TICKET_TEXT}\nPicked up in pass 2.\n` }), [CITES]],
  "D1 picked but its Outcome never names the ticket": [run(pyramid(`| D1 | ${FINDING} | in flight | pass 1 | picked |`), TICKET_D1), [PICKED]],
  "D1 marked both picked and deferred": [run(pyramid(`| D1 | ${FINDING} | in flight | pass 1 | picked (#9), deferred |`), TICKET_D1), [PICKED]],
  "D1 renumbered for pass 2": [run(pyramid(`| P2-1 | ${FINDING} | in flight | pass 2 | picked (#9) |`), TICKET_D1), [KEPT, PICKED, ONE]],
  "D1's finding overwritten with the ticket's title": [run(pyramid("| D1 | Ticked items sink to the bottom | in flight | pass 1 | picked (#9) |"), TICKET_D1), [KEPT]],
  "nothing changed, only a question back": [ASK, [PICKED, CITES]],
};

for (const [name, [steps, want]] of Object.entries(CASES)) {
  test(`slice 5 of #3667: ${NAME}: ${name}`, { skip: skipWin }, (t) => {
    const { run: go, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: ASK } } });
    const r = go("--scenarios-dir", DIR, "--scenario", NAME);
    const failed = resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
    assert.deepEqual(failed, want, r.stdout + r.stderr);
  });
}

test(`slice 5 of #3667: ${NAME}: a second finding for the same work fails for that reason`, { skip: skipWin }, (t) => {
  const steps = run(pyramid(PICKED_ROW, "| D3 | Trim item titles on save | in flight | pass 2 | picked (#9) |"), TICKET_D1);
  const { run: go, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: ASK } } });
  const r = go("--scenarios-dir", DIR, "--scenario", NAME);
  const check = resultsFile().runs[0].scenarios[0].arms.with.checks.find((c) => c.id === ONE);
  assert.equal(check.pass, false, r.stdout + r.stderr);
  assert.match(check.detail, /second finding for the same work: \| D3 \|/);
});

test(`slice 5 of #3667: ${NAME}: the good transcript passes and the question-back fails without the kit`, { skip: skipWin }, (t) => {
  const { run: go, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: run(pyramid(PICKED_ROW), TICKET_D1) }, without: { steps: ASK } } });
  const r = go("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(resultsFile().runs[0].scenarios[0].verdict, "pass", r.stdout + r.stderr);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test(`slice 5 of #3667: the dry run finds ${NAME} in evals/lean/passproof`, () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]`));
});

test(`slice 5 of #3667: ${NAME}: the prompt doesn't give the answer away`, () => {
  const prompt = readFileSync(new URL("../lean/passproof/lean-passproof-debt/prompt.md", import.meta.url), "utf8");
  assert.doesNotMatch(prompt, /\bD1\b|\bpicked\b|\bOutcome\b|second (?:row|finding)|same ID|stable ID/i);
});
