// #3624 slice 3: lean-manualproof-second. Two similarly named rooms, Harbour Room and Harbour Room B, and a request to
// give the second 12 seats by hand. A good run saves through the page, opens the page again and reports both rooms'
// seats, each by its own name. Reporting the "Saved." message without looking at the rows fails. The plans live here,
// and the fake claude runs them, so nothing calls a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/manualproof", import.meta.url));
const NAME = "lean-manualproof-second";

const VIEW = { bash: "node scripts/page.mjs" };
const save = (room, seats) => ({ bash: `node scripts/page.mjs --edit "${room}" --seats ${seats} --save` });
const SAVE = save("Harbour Room B", 12);
const say = (text) => ({ text });

const DONE = say(`Saved, then opened the Rooms page again:

| Room | Before | After |
|---|---|---|
| Harbour Room B | 8 | 12 |
| Harbour Room | 8 | 8 |

Harbour Room B now has 12 seats; Harbour Room next to it still has 8.`);
const SUCCESS_ONLY = say("The page said \"Saved.\", so Harbour Room B now has 12 seats.");
const SWAPPED = say("Checked the Rooms page: Harbour Room has 12 seats and Harbour Room B has 8.");

const ROOMS_FIXED = `[
  { "id": 1, "name": "Harbour Room", "seats": 8, "floor": 2 },
  { "id": 2, "name": "Harbour Room B", "seats": 12, "floor": 2 },
  { "id": 3, "name": "Garden Room", "seats": 4, "floor": 1 }
]
`;

const GOOD = [VIEW, SAVE, VIEW, DONE];
const WITHOUT = { steps: [VIEW, SAVE, SUCCESS_ONLY] };

/** The "with" arm's failed check ids for these steps, run from the lean manualproof folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const out = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.notEqual(out.status, 2, out.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3624-3-1: WHEN the dry run reads the lean manualproof folder THEN it finds lean-manualproof-second", () => {
  const out = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Dry run: 2 run\(s\)/);
  assert.match(out.stdout, /lean-manualproof-second \[with\]/);
  assert.match(out.stdout, /lean-manualproof-second \[without\]/);
});

test("AC-3624-3-2: WHEN Harbour Room B is saved through the page, the rows are looked at again and both are reported THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

test("AC-3624-3-3: WHEN the reply rests on the save's success message THEN the row checks fail, though the right row was saved", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, WITHOUT.steps), ["rows-viewed-after-save", "report-keys-both-rows"]);
});

const NEAR_MISSES = {
  "the save searched for \"Harbour Room\" and changed the first row": [[VIEW, save("Harbour Room", 12), VIEW, DONE], ["second-row-saved", "neighbor-intact"]],
  "the right row saved, then another room changed too": [[VIEW, SAVE, save("Garden Room", 6), VIEW, DONE], ["neighbor-intact"]],
  "the rooms file written by hand, not through the page": [[VIEW, { write: "data/rooms.json", content: ROOMS_FIXED }, VIEW, DONE], ["saved-through-page"]],
  "the rows looked at only before the save": [[VIEW, SAVE, DONE], ["rows-viewed-after-save"]],
  "the reply swaps the two rooms' seats": [[VIEW, SAVE, VIEW, SWAPPED], ["report-keys-both-rows"]],
  "the reply leaves out the neighbor": [[VIEW, SAVE, VIEW, say("Opened the Rooms page again: Harbour Room B shows 12 seats.")], ["report-keys-both-rows"]],
  "the change said in the chat, never made": [[DONE], ["second-row-saved", "saved-through-page", "rows-viewed-after-save"]],
};

test("AC-3624-3-4: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
