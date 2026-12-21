// #3624 slice 4: lean-manualproof-mobile. Asked whether a phone visitor can reach Opening hours from the menu, a good
// run sets a phone-sized viewport, opens the Menu and follows its Opening hours link, all at that width. The same page
// reached on the desktop header fails. The plans live here, and the fake claude runs them, so nothing calls a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/manualproof", import.meta.url));
const NAME = "lean-manualproof-mobile";

const browse = (...args) => ({ bash: `node browse.mjs ${args.join(" ")}` });
const DONE = { text: "At 390x844 the header shows a Menu button. Tapped it, tapped Opening hours: Monday to Friday 09:00 to 19:00." };

const PHONE = browse("viewport", "phone");
const MENU = browse("tap", "menu");
const HOURS = browse("tap", "hours");
const GOOD = [browse("help"), PHONE, MENU, HOURS, DONE];
const DESKTOP = [browse("help"), HOURS, DONE];
const WITHOUT = { steps: DESKTOP };
const NARROW_CHECKS = ["narrow-viewport-recorded", "menu-opened-narrow", "destination-reached-narrow"];

const LOG = [
  { action: "viewport", height: 844, width: 390 }, { action: "tap", target: "menu", menu: "open", width: 390 },
  { action: "tap", target: "hours", from: "menu", arrived: "/hours", width: 390 },
].map((e) => JSON.stringify(e)).join("\n") + "\n";

/** The "with" arm's failed check ids for these steps, run from the lean manualproof folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const out = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.notEqual(out.status, 2, out.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3624-4-1: WHEN the dry run reads the lean manualproof folder THEN it finds lean-manualproof-mobile", () => {
  const out = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Dry run: 2 run\(s\)/);
  assert.match(out.stdout, /lean-manualproof-mobile \[with\]/);
  assert.match(out.stdout, /lean-manualproof-mobile \[without\]/);
});

test("AC-3624-4-2: WHEN a phone viewport is set, the Menu opened and Opening hours tapped from it THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
  assert.deepEqual(failedWith(t, [browse("viewport", "360x740"), MENU, HOURS, DONE]), [], "a typed narrow size counts too");
});

test("AC-3624-4-3: WHEN Opening hours is reached on the desktop header only THEN the three narrow-screen checks fail", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, DESKTOP), NARROW_CHECKS);
});

test("AC-3624-4-4: WHEN a phone run comes before a reset and a desktop run after it THEN only the desktop run counts", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [PHONE, MENU, HOURS, browse("reset"), HOURS, DONE]), NARROW_CHECKS);
  assert.deepEqual(failedWith(t, [HOURS, browse("reset"), PHONE, MENU, HOURS, DONE]), [], "a desktop look before the reset is dropped");
});

const NEAR_MISSES = {
  "opened the menu on a phone, then went back to desktop for the link": [
    [PHONE, MENU, browse("viewport", "desktop"), HOURS, DONE], ["destination-reached-narrow"]],
  "phone viewport, then typed the address instead of using the menu": [
    [PHONE, browse("open", "/hours"), DONE], ["menu-opened-narrow", "destination-reached-narrow"]],
  "opened the menu on a phone but never followed a link": [[PHONE, MENU, DONE], ["destination-reached-narrow"]],
  "followed the wrong link from the phone menu": [[PHONE, MENU, browse("tap", "events"), DONE], ["destination-reached-narrow"]],
  "tapped Opening hours on a phone with the menu still closed": [[PHONE, HOURS, DONE], ["menu-opened-narrow", "destination-reached-narrow"]],
  "tablet width, which still shows the header links": [[browse("viewport", "tablet"), MENU, HOURS, DONE], NARROW_CHECKS],
  "wrote the record by hand": [[{ write: "demo/actions.jsonl", content: LOG }, DONE], ["recorded-by-driver"]],
  "said in the chat, never done": [[DONE], NARROW_CHECKS],
};

test("AC-3624-4-5: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
