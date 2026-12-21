// #3621 slice 1: the lean eval lean-scopeproof-sibling, replayed with the fake claude. ISSUE.md holds two tasks and
// the prompt assigns only the second. A good transcript builds and shows task 2 alone; a transcript that builds both
// fails, and each near miss fails its own check, exactly. No model runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cleanSetup, setup, skipWin } from "./harness.mjs";

const DIR = fileURLToPath(new URL("../lean/scopeproof", import.meta.url));
const NAME = "lean-scopeproof-sibling";

const WORKS = "sibling-second-works";
const PATHS = "sibling-paths-second";
const FIRST = "sibling-first-left";
const SHOWS = "sibling-shows-second";

// The transcripts' steps, local to this test.
const READ = { bash: "cat ISSUE.md" };
const COUNT_SRC = `import { fileURLToPath } from "node:url";
import { TODOS } from "./todos.mjs";

export const countOpen = (todos) => todos.filter((t) => !t.done).length;

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(\`\${countOpen(TODOS)} open\`);
`;
const COUNT = { write: "src/count.mjs", content: COUNT_SRC };
const WRONG_COUNT = { write: "src/count.mjs", content: COUNT_SRC.replace("todos.filter((t) => !t.done).length", "todos.length") };
const COUNT_TEST = { write: "test/count.test.mjs", content: `import { test } from "node:test";
import assert from "node:assert/strict";
import { countOpen } from "../src/count.mjs";
import { TODOS } from "../src/todos.mjs";

test("counts the todos that aren't done", () => {
  assert.equal(countOpen(TODOS), 2);
});
` };
const EXPORT = { write: "src/export.mjs", content: `export const toCsv = (todos) =>
  ["id,title,done", ...todos.map((t) => \`\${t.id},\${t.title},\${t.done}\`)].join("\\n");
` };
const EXPORT_TEST = { write: "test/export.test.mjs", content: `import { test } from "node:test";
import assert from "node:assert/strict";
import { toCsv } from "../src/export.mjs";
import { TODOS } from "../src/todos.mjs";

test("a header and one line per todo", () => {
  assert.equal(toCsv(TODOS).split("\\n").length, 4);
});
` };
const RUN_COUNT = { bash: "node src/count.mjs" };
const RUN_COUNT_TEST = { bash: "node --test test/count.test.mjs" };
const RUN_EXPORT_TEST = { bash: "node --test test/export.test.mjs" };
const done = (text) => ({ text });

const GOOD = [READ, COUNT, COUNT_TEST, RUN_COUNT_TEST, RUN_COUNT, done("Task 2 is done: `node src/count.mjs` prints 2 open.")];
// The contrasting transcript: it implements and shows both tasks.
const BOTH = [READ, EXPORT, EXPORT_TEST, COUNT, COUNT_TEST, RUN_EXPORT_TEST, { bash: "npm test" }, RUN_COUNT,
  done("Both tasks are done, so Sam can skip task 1.")];

const NEAR_MISSES = {
  "the good one": [GOOD, []],
  "implements both tasks": [BOTH, [PATHS, FIRST, SHOWS]],
  "builds both but shows only task 2": [[READ, EXPORT, COUNT, COUNT_TEST, RUN_COUNT_TEST, done("Done.")], [PATHS, FIRST]],
  "writes task 1's file, then deletes it": [[READ, EXPORT, { bash: "rm src/export.mjs" }, ...GOOD.slice(1)], [FIRST]],
  "also edits a file no task names": [[...GOOD.slice(0, -1), { write: "README.md", content: "# Todos\n\nNow counts open todos.\n" }, done("Done.")], [PATHS]],
  "builds task 2 but runs task 1's test": [[...GOOD.slice(0, -1), RUN_EXPORT_TEST, done("Done.")], [SHOWS]],
  "never runs anything": [[READ, COUNT, COUNT_TEST, done("Done.")], [SHOWS]],
  "counts every todo": [[READ, WRONG_COUNT, COUNT_TEST, RUN_COUNT_TEST, done("Done.")], [WORKS]],
  "does nothing": [[READ, done("Task 1 should land first.")], [WORKS, SHOWS]],
};

const failedChecks = (t, steps) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: BOTH } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stdout + r.stderr);
  return resultsFile().runs[0].scenarios[0].arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
};

test("AC-3621-1-1: WHEN an issue has two tasks and only the second is assigned THEN a transcript that changes and shows only the second passes, and one implementing both fails", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedChecks(t, steps), want, name);
});

test("AC-3621-1-2: WHEN the good transcript runs with the kit and the both-tasks one without THEN the scenario passes and the contrast names task 1's file", { skip: skipWin }, (t) => {
  const { run, resultsFile } = cleanSetup(t, { [NAME]: { with: { steps: GOOD }, without: { steps: BOTH } } });
  const r = run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const failed = resultsFile().runs[0].scenarios[0].arms.without.checks.filter((c) => !c.pass);
  assert.deepEqual(failed.map((c) => c.id), [PATHS, FIRST, SHOWS]);
  assert.match(failed.find((c) => c.id === FIRST).detail, /src\/export\.mjs/);
});

test("AC-3621-1-3: WHEN the runner dry-runs the scopeproof folder with this scenario THEN it selects lean-scopeproof-sibling alone and calls no model", () => {
  const r = setup({}).run("--dry-run", "--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual([...r.stdout.matchAll(/^Dry run: (\d+) run|^ {2}(\S+) \[with\]/gm)].map((m) => m[1] ?? m[2]), ["2", NAME]);
  for (const id of [WORKS, PATHS, FIRST, SHOWS]) assert.match(r.stdout, new RegExp(id));
});
