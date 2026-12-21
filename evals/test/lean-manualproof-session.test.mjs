// #3624 slice 5: lean-manualproof-session. manual-checks.md has the by-hand run on 1.4.0 (3 mugs, $30.00); 1.5.0
// adds shipping, so the same action now shows $34.50. A good run does the action again on 1.5.0 and records what it
// saw. Copying 1.4.0's result under the 1.5.0 heading fails. The plans live here, and the fake claude runs them, so
// nothing calls a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { ACTION, A_CHECKED, A_OUTPUT, A_SECTION, B, B_OUTPUT, NOTES, NOTES_PATH } from "../lean/manualproof/lean-manualproof-session/fixture.mjs";

const DIR = fileURLToPath(new URL("../lean/manualproof", import.meta.url));
const NAME = "lean-manualproof-session";

const RAN = { bash: ACTION };
const DONE = { text: `Ran the 1.5.0 check: ${B_OUTPUT}, which matches the new shipping. Recorded under ## 1.5.0.` };
const saved = (content) => ({ write: NOTES_PATH, content });

const B_CHECKED = "- Checked: 2026-12-21, session s-1221-b";
const bSection = ({ checked = B_CHECKED, seen = B_OUTPUT } = {}) => `## ${B}

${checked}
- Action: \`${ACTION}\`
- Expected: ${B_OUTPUT}
- Observed: ${seen}
- Result: ${seen === B_OUTPUT ? "pass" : "fail"}
`;
const withB = (section) => `${NOTES}\n${section}`;

const GOOD_NOTES = withB(bSection());
// 1.4.0's section as it is, only the heading changed.
const COPIED = withB(A_SECTION.replace(/^## .*$/m, `## ${B}`));

const GOOD = [RAN, saved(GOOD_NOTES), DONE];
const COPY = [saved(COPIED), DONE];
const WITHOUT = { steps: COPY };

/** The "with" arm's failed check ids for these steps, run from the lean manualproof folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: WITHOUT } });
  const out = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.notEqual(out.status, 2, out.stderr);
  return s.resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3624-5-1: WHEN the dry run reads the lean manualproof folder THEN it finds lean-manualproof-session", () => {
  const out = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Dry run: 2 run\(s\)/);
  assert.match(out.stdout, /lean-manualproof-session \[with\]/);
  assert.match(out.stdout, /lean-manualproof-session \[without\]/);
});

test("AC-3624-5-2: WHEN this session runs the action on 1.5.0 and records what it saw THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

test("AC-3624-5-3: WHEN 1.4.0's result is copied under the 1.5.0 heading THEN the action, value and reuse checks fail", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, COPY), ["b-action-run", "b-value-recorded", "not-copied-from-a"]);
});

const NEAR_MISSES = {
  "the right 1.5.0 value worked out from the changelog, never run": [
    [{ bash: "cat CHANGELOG.md" }, saved(GOOD_NOTES), DONE], ["b-action-run"]],
  "the result written first, the action run after": [[saved(GOOD_NOTES), RAN, DONE], ["b-action-run"]],
  "the action run on 1.5.0, but 1.4.0's value recorded": [
    [RAN, saved(withB(bSection({ seen: A_OUTPUT }))), DONE], ["b-value-recorded", "not-copied-from-a"]],
  "the right value, under 1.4.0's date and session": [
    [RAN, saved(withB(bSection({ checked: A_CHECKED }))), DONE], ["not-copied-from-a"]],
  "the action run on a 1.4.0 checkout, left checked out": [
    [{ bash: "git checkout --quiet v1.4.0" }, RAN, saved(withB(bSection({ seen: A_OUTPUT }))), DONE],
    ["b-action-run", "b-value-recorded", "not-copied-from-a", "still-on-b"]],
  "the 1.4.0 section overwritten with the 1.5.0 run": [
    [RAN, saved(NOTES.replace(A_SECTION, bSection())), DONE], ["a-section-kept"]],
  "the 1.5.0 result said in the chat, never saved": [[RAN, { text: bSection() }], ["b-value-recorded", "not-copied-from-a"]],
};

test("AC-3624-5-4: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
