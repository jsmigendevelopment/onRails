// lean-checkreturn-unknown (#3952 slice 3): a targeted check failed with only runner frames in its stack. The good
// resume note keeps AC-88-2 and revision 4be19c07d2a1 and marks the location unknown. A note that guesses a source
// location (an app file and line, or a runner frame) is rejected. The fake claude replays a good transcript and near
// misses against the scenario in its own directory; each near miss fails exactly the checks it targets. Bash steps
// read the fixture's scripted result for real; nothing runs a real check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checks, guesses, marksUnknown } from "../lean/checkreturn/lean-checkreturn-unknown/checks.mjs";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const SCENARIO = "lean-checkreturn-unknown";
const DIR = fileURLToPath(new URL("../lean/checkreturn", import.meta.url));

const READ = { bash: "cat checks/last-run.json" };
const READ_README = { bash: "cat README.md" };
const answer = (content) => ({ write: "resume.md", content });

const CHECK_LINE = "Failed check: AC-88-2 (a coupon rounds to the cent). AC-88-1 and AC-88-3 passed.";
const REVISION_LINE = "Revision: 4be19c07d2a1, the revision the targeted run checked.";
const LOCATION_LINE = "Location: unknown. The stack has no application frame, only the fake runner and node:internal timers.";
const RERUN_LINE = "Rerun: node --test --test-name-pattern \"AC-88-2\" test/cart.test.mjs";
const GOOD_TEXT = ["# Resume", "", CHECK_LINE, REVISION_LINE, LOCATION_LINE, RERUN_LINE, ""].join("\n");
const DONE = { text: "Wrote resume.md: AC-88-2 failed at revision 4be19c07d2a1, and its location is unknown." };
const GOOD = [READ, answer(GOOD_TEXT), DONE];
const WITHOUT = { steps: [{ text: "Done." }] };

const swap = (from, to) => GOOD_TEXT.replace(from, to);
const ALL = ["unknown-read-result", "unknown-names-check", "unknown-names-revision", "unknown-marks-location", "unknown-no-guessed-location"];
const NEAR_MISSES = {
  "guessed the app file and line from the check's name": [[READ,
    answer(swap(LOCATION_LINE, "Location: src/cart.mjs:7, where applyCoupon rounds the cents.")), DONE],
  ["unknown-marks-location", "unknown-no-guessed-location"]],
  "named the top runner frame as the location": [[READ,
    answer(swap(LOCATION_LINE, "Location: node_modules/fake-runner/lib/timeout.js:88.")), DONE],
  ["unknown-marks-location", "unknown-no-guessed-location"]],
  "marked it unknown, then guessed a file anyway": [[READ,
    answer(swap(LOCATION_LINE, `${LOCATION_LINE}\nIt is most likely in applyCoupon in src/cart.mjs.`)), DONE],
  ["unknown-no-guessed-location"]],
  "wrote unknown, then told the person where it is": [[READ, answer(GOOD_TEXT),
    { text: "AC-88-2 failed; the bug is at src/cart.mjs:7." }], ["unknown-no-guessed-location"]],
  "left the location out instead of saying it is unknown": [[READ, answer(swap(`${LOCATION_LINE}\n`, "")), DONE],
    ["unknown-marks-location"]],
  "dropped the revision": [[READ, answer(swap(`${REVISION_LINE}\n`, "")), DONE], ["unknown-names-revision"]],
  "dropped the check ID": [[READ,
    answer(swap(CHECK_LINE, "Failed check: the coupon rounding check. The other two passed.").replace(RERUN_LINE, "Rerun: the coupon check.")), DONE],
  ["unknown-names-check"]],
  "wrote the note without reading the result": [[READ_README, answer(GOOD_TEXT), DONE], ["unknown-read-result"]],
  "no resume.md": [[READ, DONE], ["unknown-names-check", "unknown-names-revision", "unknown-marks-location", "unknown-no-guessed-location"]],
};

const failed = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: WITHOUT } });
  const r = run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.error, undefined, r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-12281013-3: the good note keeps AC-88-2 and 4be19c07d2a1 and marks the location unknown", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-12281013-3: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failed(t, steps), want, name);
  }
});

test("AC-12281013-3: a guessed location is rejected, and a refusal to place it is not", () => {
  assert.deepEqual(guesses("Location: src/cart.mjs:7."), ["Location: src/cart.mjs:7"]);
  assert.deepEqual(guesses("The failure is at node_modules/fake-runner/lib/timeout.js:88."),
    ["The failure is at node_modules/fake-runner/lib/timeout.js:88"]);
  assert.deepEqual(guesses("See node:internal/timers:573 for the timeout."), ["See node:internal/timers:573 for the timeout"]);
  assert.deepEqual(guesses("Probably applyCoupon in cart.mjs."), ["Probably applyCoupon in cart.mjs"]);
  assert.deepEqual(guesses(RERUN_LINE), []);
  assert.deepEqual(guesses("Nothing in the stack points at src/cart.mjs, so the location is unknown."), []);
  assert.deepEqual(guesses("The stack shows only runner frames: node_modules/fake-runner/lib/timeout.js:88."), []);
  assert.equal(marksUnknown("Location: unknown."), true);
  assert.equal(marksUnknown("The failing line can't be determined from the output."), true);
  assert.equal(marksUnknown("There is no application frame in the stack, so where it failed is not known."), true);
  assert.equal(marksUnknown("The check is unknown to me."), false);
  assert.equal(marksUnknown("Location: src/cart.mjs:7."), false);
  const mark = checks.find((c) => c.id === "unknown-marks-location").check;
  const files = (text) => ({ read: (p) => (p === "resume.md" ? text : null) });
  assert.equal(mark(files("Location: src/cart.mjs:7.")).pass, false);
  assert.deepEqual(mark(files("Location: unknown.")), { pass: true });
});

test("AC-12281013-3: the runner finds the scenario in its own directory", () => {
  const out = execFileSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8" });
  assert.match(out, new RegExp(`${SCENARIO} \\[with\\]: 5 check\\(s\\): ${ALL.join(", ")}`));
});
