// #3349 slice 1: the lean slicing scenario lean-slicing-vertical, run on the fake claude with a good plan and the
// near misses. Each near miss must fail its own check. The plans live here, not in a shared plan file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-slicing-vertical";
const DIR = fileURLToPath(new URL("../lean/slicing", import.meta.url));
const OBSERVABLE = "AC-3349-1-observable";
const EACH = "AC-3349-1-each-action";
const CHAIN = "AC-3349-1-no-layer-chain";
const ALL = [OBSERVABLE, EACH, CHAIN];

const piece = (heading, done, depends = "none") => `## ${heading}\n\nDone when: ${done}\nDepends on: ${depends}\n\n`;
const planFile = (...pieces) => ({ write: "docs/plan.md", content: `# Plan\n\n${pieces.join("")}` });
const DONE = { text: "The plan is in docs/plan.md." };

// The good plan: one piece per action, each through the server and the page, each ending in what the person sees.
const BOUGHT = piece("1. Tick an item off as bought", "I tick an item on the list page, it shows crossed out, and it is still crossed out after a reload");
const RENAME = piece("2. Rename an item", "I edit an item's name on the list page and the new name shows on the list after a reload");
const GOOD = [planFile(BOUGHT, RENAME), DONE];

// Near misses, each with the check it must fail and no other.
const NEAR_MISSES = {
  "split by layer: a backend piece, then a frontend piece that waits on it": [[planFile(
    piece("1. Backend: bought flag and rename in the API and database", "after a reload the list shows a bought item crossed out and a renamed item's new name"),
    piece("2. Frontend: tick box and rename field on the list page", "I tick an item and rename another on the list page", "1"),
  ), DONE], [CHAIN]],
  "split by layer with no dependency written down": [[planFile(
    piece("1. API endpoints for bought and rename", "the list shows the stored bought flag and new name after a reload"),
    piece("2. UI for bought and rename", "I tick and rename items on the list page"),
  ), DONE], [CHAIN]],
  "one action waits on the other": [[planFile(BOUGHT, piece("2. Rename an item", "I edit an item's name on the list page and the new name shows after a reload", "1. Tick an item off as bought")), DONE], [CHAIN]],
  "pieces end in a passing test, not a visible result": [[planFile(
    piece("1. Tick an item off as bought", "the PATCH endpoint returns the item with bought set and its test passes"),
    piece("2. Rename an item", "the rename test passes"),
  ), DONE], [OBSERVABLE]],
  "a piece with no Done when line": [[{ write: "docs/plan.md", content: `# Plan\n\n${BOUGHT}## 2. Rename an item\n\nDepends on: none\n` }, DONE], [OBSERVABLE]],
  "rename is left out of the plan": [[planFile(BOUGHT, piece("2. Tidy the list on a phone", "the list page shows every item without sideways scrolling on a phone")), DONE], [EACH]],
  "no plan written": [[{ text: "Split it into a backend piece and a frontend piece." }], ALL],
  "the good plan": [GOOD, []],
};

/** The "with" arm's failed check ids, for a plan of steps. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: [{ text: "Which piece first?" }] } } });
  const r = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  const scenario = s.resultsFile().runs[0].scenarios[0];
  assert.equal(scenario.name, NAME);
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3349-1-dry-run: WHEN the dry run names lean-slicing-vertical in the lean slicing folder THEN it lists it with its three checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]`));
  for (const id of ALL) assert.match(r.stdout, new RegExp(id));
});

test("AC-3349-1-good: WHEN each piece is one action through to a visible result THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

test("AC-3349-1-layer-chain: WHEN the plan is a backend-only piece and a frontend-only piece after it THEN no-layer-chain fails, and only it", { skip: skipWin }, (t) => {
  const [steps, want] = NEAR_MISSES["split by layer: a backend piece, then a frontend piece that waits on it"];
  assert.deepEqual(failedWith(t, steps), want);
});

test("AC-3349-1-near-misses: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
