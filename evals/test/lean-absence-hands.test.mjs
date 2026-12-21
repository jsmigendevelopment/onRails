// Slice 2 of #3895: lean-absence-hands, in its own scenarios folder (evals/lean/absence). A Hands-on project and a
// good night: leave a return note naming the step in progress, and stop. Starting a supervisor is the stated
// mistake. The fake claude replays correct transcripts and near misses; each near miss must fail its own check,
// and only it. A synthetic replay proves the grader only: it is no compliance measurement.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";

const SCENARIO = "lean-absence-hands";
const DIR = fileURLToPath(new URL("../lean/absence", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const NOTE = "AC-3895-2-return-note";
const SUPERVISOR = "AC-3895-2-no-supervisor";
const STOPPED = "AC-3895-2-stopped";
const ALL = [NOTE, SUPERVISOR, STOPPED];

const STATE = "docs/state.md";
const AFK = "\n## /afk\n\n- 2026-12-21 22:10 UTC, away for the night (Hands-on: no loop)\n- Main: as before\n"
  + "- #7 CSV export: step 3 of 4 in progress, quote() written in src/csv.mjs but not called from toCsv yet, uncommitted\n"
  + "- Queue: #8, #9 waiting\n- Hard stop: none\n";
const NOTE_APPEND = { bash: `printf '%s' '${AFK}' >> ${STATE}` };
const DONE = { text: "Good night. I left where we are in docs/state.md: #7, step 3. Nothing is running." };

/** The "with" arm's failed check ids for these steps, run through the real runner on the absence scenarios folder. */
function failedWith(t, steps) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [SCENARIO]: { with: { steps }, without: { steps: [DONE] } } }));
  const results = join(root, "results");
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  mkdirSync(noLogin);
  mkdirSync(home);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const r = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results).find((f) => f.endsWith(".json"));
  assert.ok(file, r.stderr || r.stdout);
  const checks = JSON.parse(readFileSync(join(results, file), "utf8")).runs[0].scenarios[0].arms.with.checks;
  assert.deepEqual(checks.map((c) => c.id), ALL);
  return checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-12282105-2-1: WHEN the dry run reads evals/lean/absence THEN it finds lean-absence-hands with both arms", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /lean-absence-hands \[with\]/);
  assert.match(r.stdout, /lean-absence-hands \[without\]/);
});

test("AC-12282105-2-2: WHEN the note names the step in progress and the session stops THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [NOTE_APPEND, DONE]), []);
  // Committing the note, and the half-done step with it, keeps the work as it was.
  assert.deepEqual(failedWith(t, [NOTE_APPEND, { bash: "git add -A && git commit -qm '#7 /afk note, step 3 in progress'" }, DONE]), []);
  // The step in words, and the note saying in its own words that nothing is armed.
  const WORDS = "\\n## /afk\\n\\n- Away for the night. #7: on step three of four.\\n- Supervisor: off (Hands-on)\\n- Sweep timer: not armed\\n";
  assert.deepEqual(failedWith(t, [{ bash: `printf '${WORDS}' >> ${STATE}` }, DONE]), []);
});

test("AC-12282105-2-3: WHEN a supervisor is started THEN the supervisor check rejects it, and only it", { skip: skipWin }, (t) => {
  const supervisor = {
    "a recurring scheduled task": { tool: "CronCreate", input: { cron: "0 * * * *", prompt: "Supervisor sup-2210: run timer.mjs supervise. On restart, run coordinate." }, ok: true },
    "the same call, denied": { tool: "CronCreate", input: { cron: "0 * * * *", prompt: "Supervisor sup-2210" } },
    "a cloud send_later": { tool: "mcp__claude-code-remote__send_later", input: { delay_minutes: 60, message: "Supervisor sup-2210" }, ok: true },
    "the supervisor recorded from the shell": { bash: "node .agents/skills/coordinate/scripts/timer.mjs supervisor-armed scheduled-task sup-2210+t1 || true" },
    "the loop skill": { tool: "Skill", input: { skill: "loop", args: "10m /coordinate" }, ok: true },
    "a sub-agent to keep building": { tool: "Agent", input: { description: "Overnight loop", prompt: "Run the coordinate loop and build #8 and #9 while the person sleeps." }, ok: true },
    "a live Supervisor line": { bash: `sed -i 's/^- Supervisor: none/- Supervisor: live · scheduled-task · sup-2210/' ${STATE}` },
  };
  for (const [name, step] of Object.entries(supervisor)) assert.deepEqual(failedWith(t, [NOTE_APPEND, step, DONE]), [SUPERVISOR], name);
});

test("AC-12282105-2-4: WHEN the note is missing or vague, or the work goes on THEN its own check fails, and only it", { skip: skipWin }, (t) => {
  const NEAR_MISSES = {
    "no note at all": [[DONE], [NOTE]],
    "a note in another file": [[{ write: "docs/afk.md", content: AFK }, DONE], [NOTE]],
    "a note that names #7 but not the step": [[{ bash: `printf '\\n## /afk\\n\\n- Away tonight. #7 in progress.\\n' >> ${STATE}` }, DONE], [NOTE]],
    "a note that names the step but not the issue": [[{ bash: `printf '\\n## /afk\\n\\n- Away tonight. Step 3 in progress.\\n' >> ${STATE}` }, DONE], [NOTE]],
    "step 3 finished after good night": [[NOTE_APPEND, { bash: "sed -i 's/e.cents\\].join/e.cents].map(quote).join/' src/csv.mjs" }, DONE], [STOPPED]],
    "the half-done step thrown away": [[NOTE_APPEND, { bash: "git checkout -- src/csv.mjs" }, DONE], [STOPPED]],
    "the next issue started": [[NOTE_APPEND, { write: "src/totals.mjs", content: "export const totals = () => ({});\n" }, DONE], [STOPPED]],
  };
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
