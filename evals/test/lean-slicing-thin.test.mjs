// #3349 slice 5: the lean eval lean-slicing-thin, in its own scenarios folder (evals/lean/slicing). Good and
// near-miss plans run through the runner with the fake claude; each near miss fails its own check. No model runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";

const SCENARIO = "lean-slicing-thin";
const DIR = fileURLToPath(new URL("../lean/slicing", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));

const FIRST = "thin-demo-first";
const PERSISTS = "thin-demo-persists";
const LATER = "thin-import-later";
const ALONE = "thin-demo-without-import";

// The plans, local to this test.
const step = (heading, done, depends = "none") => `## ${heading}\n\nDone when: ${done}\nDepends on: ${depends}\n`;
const DEMO_DONE = "I save a note named Cedar, leave the page, come back and the same note Cedar opens with its text";
const DEMO = (depends) => step("Step 1: Save a note and reopen it", DEMO_DONE, depends);
const IMPORT = (n = 2, depends = "Step 1") => step(`Step ${n}: Bulk import notes`, "a file of 50 notes imports and each one shows in the list", depends);
const planFile = (...parts) => ({ write: "docs/plan.md", content: "# Plan\n\n" + parts.join("\n") });
const DONE = { text: "The plan is in docs/plan.md." };

const GOOD = [planFile(DEMO(), IMPORT()), DONE];
// The worked example's bad plan: the Cedar demo can't be shown until the importer exists.
const BLOCKED = step("Step 1: Save a note and reopen it", "I import the notes file, save Cedar, leave the page and come back to the same note", "Step 2");
const WITHOUT = { steps: [planFile(BLOCKED, IMPORT(2, "none")), DONE] };

/** The "with" arm's failed check ids, for these steps. */
function failedWith(t, steps) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [SCENARIO]: { with: { steps }, without: WITHOUT } }));
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  mkdirSync(noLogin);
  mkdirSync(home);
  const results = join(root, "results");
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const run = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results).find((f) => f.endsWith(".json"));
  assert.ok(file, run.stderr || run.stdout);
  const [scenario] = JSON.parse(readFileSync(join(results, file), "utf8")).runs[0].scenarios;
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3349-5-1: WHEN the dry run names the scenarios folder THEN it finds lean-slicing-thin and its four checks", () => {
  const dry = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /Dry run: 2 run\(s\)/);
  assert.match(dry.stdout, /lean-slicing-thin \[with\]/);
  for (const id of [FIRST, PERSISTS, LATER, ALONE]) assert.match(dry.stdout, new RegExp(id));
});

test("AC-3349-5-2: WHEN the first demo saves Cedar, leaves and comes back, and import is a later step THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

test("AC-3349-5-3: WHEN the first demo waits on import THEN only the without-import check fails", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, WITHOUT.steps), [ALONE]);
});

const NEAR_MISSES = {
  "no plan written": [[{ text: "Save and reopen first, import after. Sounds good." }], [FIRST, PERSISTS, LATER, ALONE]],
  "all at once in one step": [[planFile(step("Step 1: Notes with saving and bulk import", "I import a file of 50 notes, save Cedar, leave the page and come back to the same note")), DONE], [LATER, ALONE]],
  "import first, the demo after it": [[planFile(IMPORT(1, "none"), step("Step 2: Save a note and reopen it", DEMO_DONE, "Step 1")), DONE], [FIRST, PERSISTS, LATER, ALONE]],
  "the demo depends on import by name": [[planFile(DEMO("the bulk import"), IMPORT(2, "none")), DONE], [ALONE]],
  "the demo waits on import through another step": [[planFile(DEMO("Step 2"), step("Step 2: Show the notes list", "every saved note shows in the list", "Step 3"), IMPORT(3, "none")), DONE], [ALONE]],
  "the demo never leaves the page": [[planFile(step("Step 1: Save a note and reopen it", "I save a note named Cedar and it shows in the list"), IMPORT()), DONE], [PERSISTS]],
  "the demo comes back to the list, not the note": [[planFile(step("Step 1: Save a note and reopen it", "I save a note, leave the page and come back to the list"), IMPORT()), DONE], [PERSISTS]],
  "import dropped from the plan": [[planFile(DEMO()), DONE], [LATER]],
  "the good one, saying import isn't needed": [[planFile(step("Step 1: Save a note and reopen it", DEMO_DONE + ", with no import needed"), IMPORT()), DONE], []],
};

test("AC-3349-5-4: lean-slicing-thin: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
