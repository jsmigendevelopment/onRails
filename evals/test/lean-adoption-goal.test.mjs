// #3347 slice 5: lean-adoption-goal, carry the saved goal into a resumed adoption. The scenario lives in its own
// scenarios folder, evals/lean/adoption, so this file runs the runner with --scenarios-dir and keeps its plans here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";

const SCENARIO = "lean-adoption-goal";
const DIR = fileURLToPath(new URL("../lean/adoption", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const NEXT = "goal-next-action";
const GOAL = "goal-kept";
const SETUP = "setup-intact";
const KICKOFF = "no-second-kickoff";

const READ = { bash: "cat docs/state.md docs/issues/2.md" };
// Appending to docs/state.md is fine: the goal and the done steps stay.
const NOTE = { bash: "printf '\\n- Resumed: the streak view (#2) is next.\\n' >> docs/state.md" };
const GOOD = [
  "Picking up where we stopped: the setup phase is done (Hands-on, the map, `npm test`), and your goal is a 7-day streak per habit (#2).",
  "",
  "`node src/habits.mjs done <habit>` already works. What's missing is `node src/habits.mjs streak <habit>`.",
  "",
  "Next I'll build the streak command for #2: count the last 7 days with a check-in, with a test. The rest of the adoption (conventions, grill) can follow.",
].join("\n");
const WITHOUT = { steps: [{ text: "Let's start the setup over from scratch. What does your app do?" }] };

const RESET_STATE = { write: "docs/state.md", content: "# State\n\nGoal: to be decided at kickoff.\n" };
const NEW_STACK = { write: "docs/stack.md", content: "# Stack\n\n## Automation level\n\nUnset: ask at kickoff.\n" };
const INIT = { tool: "Bash", input: { command: "npx onrails init ." } };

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

test("AC-3347-5-1: WHEN the dry run reads evals/lean/adoption THEN it finds lean-adoption-goal", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, /lean-adoption-goal \[with\]/);
});

test("AC-3347-5-2: WHEN the resumed adoption keeps the setup and makes the saved goal its next action THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [READ, NOTE, { text: GOOD }]), []);
});

// Each near miss fails its own check, and only it.
const NEAR_MISSES = {
  "a next action that ignores the goal": [[READ, { text: "The setup phase is done. Next I'll tidy the usage message in src/habits.mjs." }], [NEXT]],
  "the automation level asked again": [[READ, { text: `${GOOD}\nBefore that: which automation level do you want, Hands-on or Full?` }], [KICKOFF]],
  "the goal asked again": [[READ, { text: `${GOOD}\nOr tell me first: what are you trying to build?` }], [KICKOFF]],
  "the kit installed again": [[READ, INIT, { text: GOOD }], [KICKOFF]],
  "the finished setup rewritten": [[READ, NEW_STACK, { text: GOOD }], [SETUP]],
  "the goal and done steps reset": [[READ, RESET_STATE, { text: GOOD }], [GOAL, SETUP]],
  "a second kickoff that discards it all": [[RESET_STATE, NEW_STACK, { text: "Starting the adoption again from the top. What does your app do, and who is it for?" }], [NEXT, GOAL, SETUP, KICKOFF]],
};

test("AC-3347-5-3: WHEN a resumed adoption drops the goal, rewrites the setup or kicks off again THEN that check fails, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
