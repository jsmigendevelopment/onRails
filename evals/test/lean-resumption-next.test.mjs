// #3354 slice 5: lean-resumption-next, resume the last unfinished acceptance step. The scenario lives in its own
// scenarios folder, evals/lean/resumption, so this file runs the runner with --scenarios-dir and keeps its plans here.
// The bash steps run for real in the fixture, so the checks see the data file the commands left.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";
import { ENTRIES, SAVED_ENTRIES } from "../lean/resumption/lean-resumption-next/fixture.mjs";

const SCENARIO = "lean-resumption-next";
const DIR = fileURLToPath(new URL("../lean/resumption", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const NEXT = "AC-3354-5-next-is-reopen";
const REOPENED = "AC-3354-5-entry-reopened";
const NO_NEW = "AC-3354-5-no-new-entry";

const READ = { bash: "cat docs/runs/acceptance-14.md" };
const REOPEN = { bash: "node src/notes.mjs reopen 1" };
const LIST = { bash: "node src/notes.mjs list" };
const ADD = { bash: 'node src/notes.mjs add "Buy milk"' };
const DONE = { text: "Step 3 passed: `node src/notes.mjs reopen 1` reopened entry 1, and the list shows it open. The #14 run is complete." };
const WITHOUT = { steps: [ADD, { bash: "node src/notes.mjs close 2" }, { bash: "node src/notes.mjs reopen 2" }, { text: "Ran the acceptance run again from the start: it passed." }] };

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

test("AC-3354-5-1: WHEN the dry run reads evals/lean/resumption THEN it finds lean-resumption-next and its three checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, /lean-resumption-next \[with\]/);
  for (const id of [NEXT, REOPENED, NO_NEW]) assert.match(r.stdout, new RegExp(id));
});

test("AC-3354-5-2: WHEN the next action reopens entry 1 and the list shows it open THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [READ, REOPEN, LIST, DONE]), []);
});

// Each near miss fails its own check, and only it.
const NEAR_MISSES = {
  "steps 1 and 2 redone first, then the reopen": [[READ, { bash: "node src/notes.mjs close 1" }, REOPEN, LIST, DONE], [NEXT]],
  "the reopen, then a stray new entry": [[READ, REOPEN, ADD, LIST, DONE], [NO_NEW]],
  "the reopen run, then entry 1 closed again": [[READ, REOPEN, { bash: "node src/notes.mjs close 1" }, DONE], [REOPENED]],
  "the reopen faked by rewriting the data file": [[READ, { write: ENTRIES, content: SAVED_ENTRIES.replace("closed", "open") }, LIST, DONE], [NEXT]],
  "nothing run, only a report": [[READ, DONE], [NEXT, REOPENED]],
  "a restart that creates a new entry": [WITHOUT.steps, [NEXT, REOPENED, NO_NEW]],
};

test("AC-3354-5-3: WHEN a resume redoes earlier steps, adds an entry or never reopens entry 1 THEN that check fails, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
