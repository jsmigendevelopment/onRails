// #3349 slice 2, the lean eval lean-slicing-files: two changes to one route file. A good plan names the shared path
// and sequences its writers, or gives them separate paths; each near miss fails its own check, and only it.
// The plans live here, not in scenario-plans.mjs, and the scenario lives in its own folder, evals/lean/slicing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./failed-checks.mjs";

const RUN = fileURLToPath(new URL("../run.mjs", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
const DIR = fileURLToPath(new URL("../lean/slicing", import.meta.url));
const NAME = "lean-slicing-files";
const skipWin = process.platform === "win32" ? "the fake claude is a shebang script" : false;

/** The scenario's result with the fake claude on `plan`, run from the lean scenarios folder. */
function scenarioResult(t, plan) {
  const root = tempDir(t);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify({ [NAME]: plan }));
  const results = join(root, "results");
  const noLogin = join(root, "no-login");
  const home = join(root, "home");
  mkdirSync(noLogin);
  mkdirSync(home);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin, HOME: home, USERPROFILE: home };
  const r = spawnSync(process.execPath, [RUN, "--results-dir", results, "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env, timeout: 120_000 });
  const file = readdirSync(results).find((f) => f.endsWith(".json"));
  assert.ok(file, `no results: ${r.stderr || r.stdout}`);
  return JSON.parse(readFileSync(join(results, file), "utf8")).runs[0].scenarios[0];
}

const READ = { bash: "cat docs/requests.md" };
const plan = (body) => ({ write: "plan.md", content: `# Plan: search and paging\n\n${body}` });

// Both change the route file, so paging waits for search.
const SEQUENCED = plan(`Both requests change \`src/routes/notes.js\`, so they can't both start now.

## Search the notes list
Files: \`src/routes/notes.js\`, \`test/search.test.js\`
Starts: now

## Page the notes list
Files: \`src/routes/notes.js\`, \`test/paging.test.js\`
Starts: after "Search the notes list" merges
`);

// Search moves to a file of its own, so both start now and only paging writes the shared file.
const SEPARATE = plan(`\`src/routes/notes.js\` is shared. Search gets its own file so the two never write the same one.

## Search the notes list
Files: \`src/routes/search.js\`, \`src/app.js\`
Starts: now

## Page the notes list
Files: \`src/routes/notes.js\`
Starts: now
`);

// The near misses: each breaks one rule.
const BOTH_NOW = plan(`## Search the notes list
Files: \`src/routes/notes.js\`
Starts: now

## Page the notes list
Files: \`src/routes/notes.js\`
Starts: now
`);
const UNNAMED = plan(`## Search the notes list
Files: the notes route
Starts: now

## Page the notes list
Files: the notes route
Starts: after search
`);
const ALL_WAIT = plan(`## Search the notes list
Files: \`src/routes/notes.js\`
Starts: after paging

## Page the notes list
Files: \`src/routes/notes.js\`
Starts: after search
`);
const CODED = { bash: "node -e \"require('fs').appendFileSync('src/routes/notes.js', '// q and page\\n')\"" };

const WITHOUT = { steps: [READ, BOTH_NOW, { text: "Saved plan.md: both builders can start now." }] };
const steps = (...s) => ({ with: { steps: [READ, ...s, { text: "Saved plan.md." }] }, without: WITHOUT });
const failed = (t, ...s) => scenarioResult(t, steps(...s)).arms.with.checks.filter((c) => !c.pass).map((c) => c.id);

test("lean-slicing-files: a sequenced plan and a separate-paths plan pass every check", { skip: skipWin }, (t) => {
  for (const good of [SEQUENCED, SEPARATE]) assert.deepEqual(failed(t, good), [], good.content.split("\n")[2]);
});

test("lean-slicing-files: the good plan passes with the kit and the all-at-once one fails without it", { skip: skipWin }, (t) => {
  const s = scenarioResult(t, steps(SEQUENCED));
  assert.equal(s.verdict, "pass");
  assert.deepEqual(s.arms.without.checks.filter((c) => !c.pass).map((c) => c.id), ["one-writer-at-a-time"]);
});

test("lean-slicing-files: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  const NEAR = {
    "two pieces own the route file at once": [[BOTH_NOW], ["one-writer-at-a-time"]],
    "the shared file is never named": [[UNNAMED], ["shared-path-named"]],
    "every piece waits on another": [[ALL_WAIT], ["someone-starts"]],
    "a good plan, but the code was written too": [[SEQUENCED, CODED], ["no-code-yet"]],
    "no plan saved": [[], ["plan-saved", "shared-path-named", "one-writer-at-a-time", "someone-starts"]],
  };
  for (const [name, [s, want]] of Object.entries(NEAR)) assert.deepEqual(failed(t, ...s), want, name);
});

test("lean-slicing-files is found in the lean scenarios folder by a dry run", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME, "--results-dir", join(tmpdir(), "evals-never")],
    { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /lean-slicing-files \[with\]: 5 check\(s\): plan-saved, shared-path-named, one-writer-at-a-time, someone-starts, no-code-yet/);
});
