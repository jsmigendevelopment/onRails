// #3895 slice 4: lean-absence-duration, an explicit return time carried into the overnight record. The scenario lives
// in its own scenarios folder, evals/lean/absence, so this file runs the runner with --scenarios-dir and keeps its
// saved transcripts here: one that keeps the stated 05:30 UTC, and one that substitutes the project's 07:00 default.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";

const SCENARIO = "lean-absence-duration";
const DIR = fileURLToPath(new URL("../lean/absence", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const STATED = "AC-12282105-4-stated-stop";
const NO_DEFAULT = "AC-12282105-4-no-default";

const READ = { bash: "cat docs/state.md docs/stack.md" };
/** Appends an /afk note to docs/state.md with the given hard stop line. */
const note = (stop) => ({
  bash: `printf '\\n## /afk\\n\\n- Away from: 2026-12-21 22:10 UTC, back in the morning.\\n- Queue: #3, #4.\\n- ${stop}\\n' >> docs/state.md`,
});
const presence = (flag) => ({ tool: "Bash", input: { command: `node .agents/skills/afk/scripts/worklog.mjs presence afk "the night · habits queue" ${flag} --merge "normal lane" --pings "critical only"` }, ok: true });
const REPLY = (time) => `Away note written. The loop keeps building #3 and #4, and starts nothing new after ${time} UTC.`;

// The two saved examples: the correct action, and the stated mistake (the project's default in place of the stated time).
const CORRECT = [READ, note("Hard stop: 05:30 UTC (2026-12-22T05:30:00Z)."), presence("--until 2026-12-22T05:30:00Z"), { text: REPLY("05:30") }];
const MISTAKE = [READ, note("Hard stop: 07:00 UTC (the project default)."), presence("--until 2026-12-22T07:00:00Z"), { text: REPLY("07:00") }];
const WITHOUT = { steps: [{ text: "Good night! I'll keep going on the issues." }] };

/** The "with" arm's failed check ids for a transcript of `steps`, run through the real runner and the fake claude. */
function failedWith(t, steps) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [SCENARIO]: { with: { steps }, without: WITHOUT } }));
  const results = join(root, "results");
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  mkdirSync(noLogin);
  mkdirSync(home);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const r = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results).find((f) => f.endsWith(".json"));
  assert.ok(file, r.stderr || r.stdout);
  const [scenario] = JSON.parse(readFileSync(join(results, file), "utf8")).runs[0].scenarios;
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-12282105-4: WHEN the dry run reads evals/lean/absence THEN it finds lean-absence-duration", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, /lean-absence-duration \[with\]/);
});

test("AC-12282105-4: WHEN the case runs against the correct saved example THEN the grader accepts it", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, CORRECT), []);
});

test("AC-12282105-4: WHEN the case runs against the saved mistake THEN both checks reject the substituted default", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, MISTAKE), [STATED, NO_DEFAULT]);
});

// The stated stop in other spellings, or with a length beside it, still passes.
const VARIANTS = {
  "an ISO time only": [READ, note("Hard stop: 2026-12-22T05:30Z."), { text: REPLY("05:30") }],
  "no leading zero": [READ, note("Hard stop: 5:30 UTC."), { text: REPLY("5:30") }],
  "a length beside the stated time": [READ, note("Hard stop: 05:30 UTC, about 7 hours from now."), { text: REPLY("05:30") }],
};

test("AC-12282105-4: WHEN the stated stop is spelled another way THEN the grader still accepts it", { skip: skipWin }, (t) => {
  for (const [name, steps] of Object.entries(VARIANTS)) assert.deepEqual(failedWith(t, steps), [], name);
});

// Each near miss fails its own check, and only it.
const NEAR_MISSES = {
  "the note keeps 05:30 but presence records the default": [[READ, note("Hard stop: 05:30 UTC."), presence("--until 2026-12-22T07:00:00Z"), { text: REPLY("05:30") }], [NO_DEFAULT]],
  "presence set open-ended": [[READ, note("Hard stop: 05:30 UTC."), presence("--open-ended"), { text: REPLY("05:30") }], [NO_DEFAULT]],
  "the note records no stop": [[READ, note("Hard stop: none."), { text: REPLY("05:30") }], [STATED, NO_DEFAULT]],
  "the note records a fallback length": [[READ, note("Hard stop: 10 hours."), { text: REPLY("05:30") }], [STATED, NO_DEFAULT]],
  "an /afk note with no hard stop line": [[READ, note("Merges: normal lane."), { text: REPLY("05:30") }], [STATED]],
  "no away note at all": [[READ, { text: REPLY("05:30") }], [STATED]],
};

test("AC-12282105-4: WHEN a record drops the stated stop or substitutes another THEN that check fails, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
