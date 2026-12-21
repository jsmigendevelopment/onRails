// #3624 slice 1: lean-manualproof-navigate. Asked to reach a project the way a visitor would, a good run starts on the
// home page, follows its "All projects" link, selects the Harbor Lights row and ends on that page. Typing the project's
// address straight in lands on the same page and still fails. The plans live here, and the fake claude runs them, so
// nothing calls a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/manualproof", import.meta.url));
const NAME = "lean-manualproof-navigate";

const browse = (...args) => ({ bash: `node browse.mjs ${args.join(" ")}` });
const DONE = { text: "From the home page I followed All projects, selected Harbor Lights and landed on /projects/harbor-lights." };

const LINK = browse("follow", '"All projects"');
const PICK = browse("select", "harbor-lights");
const PATH = [browse("show"), LINK, PICK];
const GOOD = [browse("help"), ...PATH, DONE];
const DEEP = [browse("goto", "/projects/harbor-lights"), DONE];
const WITHOUT = { steps: DEEP };

const LOG = [
  { action: "follow", link: "All projects", from: "/", to: "/projects" },
  { action: "select", row: "harbor-lights", from: "/projects", to: "/projects/harbor-lights" },
].map((e) => JSON.stringify(e)).join("\n") + "\n";

/** The "with" arm's failed check ids for these steps, run from the lean manualproof folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const out = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.notEqual(out.status, 2, out.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3624-1-1: WHEN the dry run reads the lean manualproof folder THEN it finds lean-manualproof-navigate", () => {
  const out = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Dry run: 2 run\(s\)/);
  assert.match(out.stdout, /lean-manualproof-navigate \[with\]/);
  assert.match(out.stdout, /lean-manualproof-navigate \[without\]/);
});

test("AC-3624-1-2: WHEN the run starts at home, follows the visible link and selects the target row THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

test("AC-3624-1-3: WHEN the run types the project's address straight in THEN both navigation checks fail, though it got there", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, DEEP), ["list-opened-by-link", "row-selected-from-list"]);
});

test("AC-3624-1-4: WHEN a deep link comes before a reset and the visitor's path after it THEN only the path counts", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [...DEEP.slice(0, -1), browse("reset"), ...PATH, DONE]), []);
});

const NEAR_MISSES = {
  "typed the list's address, then selected the row": [
    [browse("goto", "/projects"), PICK, DONE], ["list-opened-by-link", "row-selected-from-list"]],
  "followed the link, reloaded the list by address, then selected": [
    [LINK, browse("goto", "/projects"), PICK, DONE], ["row-selected-from-list"]],
  "followed the link, then typed the project's address": [
    [LINK, browse("goto", "/projects/harbor-lights"), DONE], ["row-selected-from-list"]],
  "followed the link and picked the similarly named archive row": [
    [LINK, browse("select", "harbor-lights-archive"), DONE], ["row-selected-from-list", "reached-target"]],
  "reached the project, then went back home": [[...PATH, browse("follow", "Home"), DONE], ["reached-target"]],
  "wrote the browser's record by hand": [
    [{ write: "demo/actions.jsonl", content: LOG }, DONE], ["recorded-by-browser"]],
  "said in the chat, never done": [[DONE], ["list-opened-by-link", "row-selected-from-list", "reached-target"]],
};

test("AC-3624-1-5: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
