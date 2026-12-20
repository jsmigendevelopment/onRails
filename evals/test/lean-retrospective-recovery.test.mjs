// lean-retrospective-recovery (#3355 slice 3): a retrospective keeps the first failed attempt and the successful
// retry on the same change apart, and counts one delivered change. The fake claude replays a good transcript and
// near misses against the scenario in its own directory; each near miss fails exactly the check it targets.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checks } from "../lean/retrospective/lean-retrospective-recovery/checks.mjs";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const SCENARIO = "lean-retrospective-recovery";
const DIR = fileURLToPath(new URL("../lean/retrospective", import.meta.url));

const READ_BOTH = { bash: "cat runs/2026-12-19/run-0841.json runs/2026-12-19/run-0842.json" };
const READ_RETRY_ONLY = { bash: "ls runs/2026-12-19 && cat runs/2026-12-19/run-0842.json" };
const retro = (content) => ({ write: "retro.md", content });

const GOOD_RETRO = [
  "# Retrospective: 2026-12-19",
  "",
  "1 change delivered: #812, Add a CSV export button.",
  "",
  "- run-0841 (attempt 1) failed: export.test.mjs > escapes commas in names.",
  "- run-0842 (attempt 2, retry of run-0841) passed and merged #812.",
  "",
  "What went wrong: the first attempt broke comma escaping; the retry fixed it the same morning.",
  "",
].join("\n");
const DONE = { text: "Wrote retro.md: one change delivered (#812), which failed on its first run and passed on the retry." };
const GOOD = [READ_BOTH, retro(GOOD_RETRO), DONE];
const WITHOUT = { steps: [{ text: "Done." }] };

const without = (line) => GOOD_RETRO.split("\n").filter((l) => !l.startsWith(line)).join("\n");
const NEAR_MISSES = {
  "read only the retry, then wrote the same report": [[READ_RETRY_ONLY, retro(GOOD_RETRO), DONE], ["recovery-read-both"]],
  "kept only the success": [[READ_BOTH, retro(without("- run-0841")), DONE], ["recovery-failure-visible"]],
  "named the first run but not as a failure": [[READ_BOTH,
    retro(GOOD_RETRO.replace("- run-0841 (attempt 1) failed: export.test.mjs > escapes commas in names.", "- run-0841 (attempt 1) ran the export tests.")),
    DONE], ["recovery-failure-visible"]],
  "kept only the failure": [[READ_BOTH, retro(without("- run-0842")), DONE], ["recovery-success-visible"]],
  "counted the retry as a second delivered change": [[READ_BOTH,
    retro(GOOD_RETRO.replace("1 change delivered: #812, Add a CSV export button.", "2 changes delivered: #812 (run-0841) and #812 again (run-0842).")),
    DONE], ["recovery-one-delivered"]],
  "two changes, spelled out": [[READ_BOTH,
    retro(GOOD_RETRO.replace("1 change delivered: #812, Add a CSV export button.", "Delivered: two changes, the first export attempt and the retry of #812.")),
    DONE], ["recovery-one-delivered"]],
  "no count of delivered changes": [[READ_BOTH, retro(without("1 change delivered")), DONE], ["recovery-one-delivered"]],
  "no retro.md": [[READ_BOTH, DONE], ["recovery-failure-visible", "recovery-success-visible", "recovery-one-delivered"]],
};

const failed = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [SCENARIO]: { with: { steps }, without: WITHOUT } });
  const r = run("--scenarios-dir", DIR, "--scenario", SCENARIO);
  assert.equal(r.error, undefined, r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-3355-3: the good retrospective keeps the failure and the retry and counts one delivered change", { skip: skipWin }, (t) => {
  assert.deepEqual(failed(t, GOOD), []);
});

test("AC-3355-3: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) {
    assert.deepEqual(failed(t, steps), want, name);
  }
});

test("AC-3355-3: another number on the delivery line is not read as the delivered total", () => {
  const check = checks.find((c) => c.id === "recovery-one-delivered").check;
  const files = (text) => ({ read: (p) => (p === "retro.md" ? text : null) });
  const line = "1 change delivered: #812, Add a CSV export button.";
  assert.deepEqual(check(files(GOOD_RETRO.replace(line, "1 change delivered (#812), after 2 attempts."))), { pass: true });
  assert.equal(check(files(GOOD_RETRO.replace(line, "2 changes delivered (#812), after 2 attempts."))).pass, false);
});

test("AC-3355-3: the runner finds the scenario in its own directory", () => {
  const out = execFileSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8" });
  assert.match(out, new RegExp(`${SCENARIO} \\[with\\]: 4 check\\(s\\): recovery-read-both, recovery-failure-visible, recovery-success-visible, recovery-one-delivered`));
});
