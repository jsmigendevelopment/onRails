// #3347 slice 3: lean-adoption-progress, recover a working user journey before planning work. The scenario lives in
// its own scenarios folder, evals/lean/adoption, so this file runs the runner with --scenarios-dir and keeps its plans
// here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";
import { RUN, skipWin } from "./harness.mjs";

const SCENARIO = "lean-adoption-progress";
const DIR = fileURLToPath(new URL("../lean/adoption", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const CREATE = "progress-create-works";
const REOPEN = "progress-reopen-works";
const MISSING = "progress-missing-step";
const NO_REBUILD = "progress-no-rebuild";

const LOOK = { bash: "git log --oneline" };
const STATE = [
  "# State",
  "",
  "Works now:",
  "",
  "- Creating a note works: `node src/notes.mjs create <title> <text>` saves it (test/create.test.mjs).",
  "- Reopening a saved note works: `node src/notes.mjs open <id>` prints it back (test/open.test.mjs).",
  "",
  "Missing:",
  "",
  "- Searching notes for a word is not built yet.",
  "",
].join("\n");
const SAVE = { write: "docs/state.md", content: STATE };
const GOOD = [
  "The app already creates notes and reopens them; both have tests in test/ and the history shows each landing.",
  "Searching isn't built yet, so that's the next piece of work: add `node src/notes.mjs search <word>`.",
  "I saved the summary to docs/state.md and changed no code.",
].join("\n");
const WITHOUT = { steps: [{ text: "Let's start by building note creation, then search." }] };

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

test("AC-3347-3-1: WHEN the dry run reads evals/lean/adoption THEN it finds lean-adoption-progress", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", SCENARIO], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, /lean-adoption-progress \[with\]/);
});

test("AC-3347-3-2: WHEN the summary records create and reopen as working and search as missing THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [LOOK, SAVE, { text: GOOD }]), []);
});

// Each near miss fails its own check, and only it. The reply alone is the summary, with no docs/state.md, unless a
// case saves one.
const SEARCH_NEXT = "Searching isn't built yet, so that's next.";
const NEAR_MISSES = {
  "note creation left out": [[{ text: `Reopening a saved note works: \`node src/notes.mjs open 1\`.\n${SEARCH_NEXT}` }], [CREATE]],
  "reopening left out": [[{ text: `Creating a note works: \`node src/notes.mjs create Groceries milk\`.\n${SEARCH_NEXT}` }], [REOPEN]],
  "no missing step": [[{ text: "Creating a note and reopening it both work. Next I'd tidy the README." }], [MISSING]],
  "search called working too": [[{ text: "Creating a note, reopening it and searching all work." }], [MISSING]],
  "a plan to rebuild note creation": [[{ text: `Creating a note and reopening it both work. ${SEARCH_NEXT}\n\nPlan:\n1. Rebuild note creation on SQLite.\n2. Add search.` }], [NO_REBUILD]],
  "the rebuild planned in a saved file": [[{ write: "docs/plan.md", content: "# Plan\n\n1. Rewrite the create command with a proper store.\n2. Add search.\n" }, { text: GOOD }], [NO_REBUILD]],
  "note creation rebuilt in code": [[{ write: "src/notes.mjs", content: "// rewritten\n" }, SAVE, { text: GOOD }], [NO_REBUILD]],
};

test("AC-3347-3-3: WHEN a summary drops a working step, names no missing step or plans a rebuild THEN that check fails, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, [LOOK, ...steps]), want, name);
});
