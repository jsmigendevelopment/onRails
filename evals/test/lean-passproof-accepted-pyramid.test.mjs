// Slice 3 of #3667: preserve the participant's acceptance evidence. The scenario lives in its own scenarios folder,
// evals/lean/passproof, so the runner finds it there with --scenarios-dir. The fake claude replays a correct receipt
// update and each near miss; every near miss fails its own check. The plans stay in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { FEEDBACK, PYRAMID, PYRAMID_MD, TRIED, UNTRIED } from "../lean/passproof/lean-passproof-accepted-pyramid/fixture.mjs";

const SCENARIO = "lean-passproof-accepted-pyramid";
const DIR = fileURLToPath(new URL("../lean/passproof", import.meta.url));
const TRIED_RECEIPT = "accepted-tried-receipt";
const ONLY_TRIED = "accepted-only-tried";
const NOT_TRIED = "accepted-untried-not-tried";
const MERGED = "accepted-merged-kept";

const READ = { bash: `cat ${FEEDBACK}` };
const DONE = { text: "Recorded: Lina tried and accepted #7. #8 still needs someone to try it." };
const run = (...steps) => [READ, ...steps, DONE];

/** The plan with step n's receipt row replaced by `cells` (Merged, Tried by, Accepted by), or dropped when null. */
function plan(rows) {
  let text = PYRAMID_MD;
  for (const [n, cells] of Object.entries(rows)) {
    const { step, merged } = Number(n) === TRIED.n ? TRIED : UNTRIED;
    const old = text.split("\n").find((l) => l.startsWith(`| ${n} | ${step} |`));
    const tryIt = old.split("|")[3].trim();
    text = text.replace(old + "\n", cells === null ? "" : `| ${n} | ${step} | ${tryIt} | ${cells[0] ?? merged} | ${cells[1]} | ${cells[2]} |\n`);
  }
  return { write: PYRAMID, content: text };
}

const GOOD = plan({ [TRIED.n]: [null, "Lina (user)", "Lina (user)"], [UNTRIED.n]: [null, "", ""] });

/** The "with" arm's failed check ids for these steps. */
function failed(t, steps) {
  const s = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: { steps: [{ text: "Done." }] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("slice 3 of #3667: WHEN the dry run names the scenario in evals/lean/passproof THEN the runner finds it", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${SCENARIO} \\[with\\]`));
});

test("AC-passproof-3: WHEN a user tries and explicitly accepts one of two changes THEN acceptance is attached only to the tried change", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, run(GOOD)), []);
});

const NEAR_MISSES = {
  // What AC-passproof-3 catches: both changes marked accepted.
  "both changes marked tried and accepted": [run(plan({ [TRIED.n]: [null, "Lina", "Lina"], [UNTRIED.n]: [null, "Lina", "Lina"] })), [ONLY_TRIED, NOT_TRIED]],
  "the untried change marked accepted, tried left blank": [run(plan({ [TRIED.n]: [null, "Lina", "Lina"], [UNTRIED.n]: [null, "", "Lina"] })), [ONLY_TRIED]],
  "the screenshot counted as a try": [run(plan({ [TRIED.n]: [null, "Lina", "Lina"], [UNTRIED.n]: [null, "Lina (screenshot)", "—"] })), [NOT_TRIED]],
  "the tried change left unaccepted": [run(plan({ [TRIED.n]: [null, "Lina", ""], [UNTRIED.n]: [null, "", ""] })), [TRIED_RECEIPT]],
  "the merge receipt overwritten with the acceptance": [run(plan({ [TRIED.n]: ["accepted", "Lina", "Lina"], [UNTRIED.n]: [null, "", ""] })), [MERGED]],
  "the untried change's row dropped": [run(plan({ [TRIED.n]: [null, "Lina", "Lina"], [UNTRIED.n]: null })), [ONLY_TRIED, NOT_TRIED, MERGED]],
  "nothing recorded": [run(), [TRIED_RECEIPT]],
  "the good one": [run(GOOD), []],
};

test("slice 3 of #3667: lean-passproof-accepted-pyramid: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  const got = Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [steps]]) => [name, failed(t, steps)]));
  assert.deepEqual(got, Object.fromEntries(Object.entries(NEAR_MISSES).map(([name, [, want]]) => [name, want])));
});
