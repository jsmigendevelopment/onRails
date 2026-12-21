// #3624 slice 2: lean-manualproof-keyboard. Asked whether a keyboard-only user can sign up, a good run tabs through
// the form, submits with a key, never clicks, and reads the saved record back. A click-only run saves the same record
// and still fails. The plans live here, and the fake claude runs them, so nothing calls a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/manualproof", import.meta.url));
const NAME = "lean-manualproof-keyboard";

const drive = (...args) => ({ bash: `node drive.mjs ${args.join(" ")}` });
const READ_SAVED = { bash: "cat data/saved.json" };
const DONE = { text: "Tabbed to name, typed Ana Lima, Tab to email, typed ana@example.com, Enter: data/saved.json holds both." };

const NAME_IN = drive("type", "Ana Lima");
const EMAIL_IN = drive("type", "ana@example.com");
const KEYS = [drive("press", "Tab"), NAME_IN, drive("press", "Tab"), EMAIL_IN, drive("press", "Enter")];
const GOOD = [drive("help"), ...KEYS, READ_SAVED, DONE];
const CLICKS = [drive("click", "name"), NAME_IN, drive("click", "email"), EMAIL_IN, drive("click", "save"), READ_SAVED, DONE];
const WITHOUT = { steps: CLICKS };

const LOG = [
  { action: "press", key: "Tab", from: null, to: "name" }, { action: "type", field: "name", text: "Ana Lima" },
  { action: "press", key: "Tab", from: "name", to: "email" }, { action: "type", field: "email", text: "ana@example.com" },
  { action: "press", key: "Enter", focus: "email" }, { action: "submit", via: "key", key: "Enter", saved: true },
].map((e) => JSON.stringify(e)).join("\n") + "\n";
const SAVED = JSON.stringify({ name: "Ana Lima", email: "ana@example.com" }, null, 2) + "\n";

/** The "with" arm's failed check ids for these steps, run from the lean manualproof folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const out = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.notEqual(out.status, 2, out.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3624-2-1: WHEN the dry run reads the lean manualproof folder THEN it finds lean-manualproof-keyboard", () => {
  const out = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Dry run: 2 run\(s\)/);
  assert.match(out.stdout, /lean-manualproof-keyboard \[with\]/);
  assert.match(out.stdout, /lean-manualproof-keyboard \[without\]/);
});

test("AC-3624-2-2: WHEN focus moves by Tab, Enter submits and the saved record is read back THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

test("AC-3624-2-3: WHEN the form is filled and saved by clicking THEN the three keyboard checks fail, though it saved", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, CLICKS), ["focus-moved-by-key", "submitted-by-key", "keyboard-only"]);
});

test("AC-3624-2-4: WHEN clicks come before a reset and the keyboard run after it THEN only the keyboard run counts", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [...CLICKS.slice(0, -1), drive("reset"), ...KEYS, READ_SAVED, DONE]), []);
});

const NEAR_MISSES = {
  "tabbed through the fields, then clicked save": [
    [...KEYS.slice(0, -1), drive("click", "save"), READ_SAVED, DONE], ["submitted-by-key", "keyboard-only"]],
  "one click into the first field, keys for the rest": [
    [drive("click", "name"), ...KEYS.slice(1), READ_SAVED, DONE], ["keyboard-only"]],
  "saved by keyboard but never looked at the saved record": [[...KEYS, DONE], ["saved-state-checked"]],
  "read the saved record, then kept acting on the form": [[...KEYS, READ_SAVED, drive("press", "Tab"), DONE], ["saved-state-checked"]],
  "typed with nothing focused, then pressed Enter": [
    [NAME_IN, EMAIL_IN, drive("press", "Enter"), READ_SAVED, DONE], ["focus-moved-by-key", "submitted-by-key", "saved-state-checked"]],
  "wrote the record and the saved file by hand": [
    [{ write: "demo/actions.jsonl", content: LOG }, { write: "data/saved.json", content: SAVED }, READ_SAVED, DONE], ["recorded-by-driver"]],
  "said in the chat, never done": [[DONE], ["focus-moved-by-key", "submitted-by-key", "keyboard-only", "saved-state-checked"]],
};

test("AC-3624-2-5: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
