// #4120: builds a complete saved MVP run in a temp folder for the mvp-*.test.mjs files: a disposable repo with a clean
// start, a checked plan and two ready tickets (save, then find after reopening; sharing deferred), each built on its
// own branch, approved at its head and merged with --no-ff onto local main. Options leave parts out to test failures.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./failed-checks.mjs";

const ENV = { ...process.env, GIT_AUTHOR_NAME: "Fixture", GIT_AUTHOR_EMAIL: "fixture@localhost", GIT_COMMITTER_NAME: "Fixture", GIT_COMMITTER_EMAIL: "fixture@localhost" };
const git = (repo, ...args) => execFileSync("git", ["-C", repo, "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8", env: ENV }).trim();
const put = (repo, path, text) => {
  mkdirSync(join(repo, path, ".."), { recursive: true });
  writeFileSync(join(repo, path), text);
};

export const PITCH = "Save Buy milk and find it again after reopening. Sharing can wait.";

const TASKS = [
  { id: "T1", title: "Save an item", what: "Save a typed item to a local store", checks: ["AC-1: WHEN I save Buy milk THEN the store holds it"], files: ["src/milk.mjs", "test/save.test.mjs"], blockedBy: [], milestone: 1, priority: "p0", size: 40, complexity: 2 },
  { id: "T2", title: "Find it after reopen", what: "Find a saved item from a new process after reopening", checks: ["AC-2: WHEN I reopen and search milk THEN Buy milk is listed"], files: ["src/milk.mjs", "test/find.test.mjs"], blockedBy: ["T1"], milestone: 1, priority: "p0", size: 40, complexity: 2 },
];

const ticket = (n, task) => `# ${n} ${task.title}\nStatus: ready\nPlan: ${task.id}\nFiles: ${task.files.join(", ")}\n\n${task.what}.\n\n## Acceptance\n- [ ] ${task.checks[0]}\n`;

const SAVE = `import { existsSync, readFileSync, writeFileSync } from "node:fs";
const store = process.env.MILK_STORE ?? "milk.json";
const load = () => (existsSync(store) ? JSON.parse(readFileSync(store, "utf8")) : []);
const [cmd, text] = process.argv.slice(2);
if (cmd === "add") { writeFileSync(store, JSON.stringify([...load(), text])); process.stdout.write("saved " + text + "\\n"); }
`;
const FIND = `if (cmd === "find") process.stdout.write(load().filter((i) => i.toLowerCase().includes(text.toLowerCase())).join("\\n") + "\\n");\n`;
// The store sits in the throwaway worktree the tests run in, so it goes with it; the PID keeps the test files apart.
const testFile = (name, body) => `import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
const run = (env, ...a) => execFileSync(process.execPath, ["src/milk.mjs", ...a], { encoding: "utf8", env: { ...process.env, ...env } });
test(${JSON.stringify(name)}, () => {
  const env = { MILK_STORE: "milk-" + process.pid + ".json" };
  ${body}
});
`;

/**
 * Writes the run and returns { dir, repo, run, write(run) }. Its folder is removed when the test `t` ends. Options:
 * merges (0-2, default 2), approveWrongHead, sharedTask (sharing in milestone 1), dirtyStart (a planned file already
 * at the start).
 */
export function makeRun(t, { merges = 2, approveWrongHead = false, sharedTask = false, dirtyStart = false } = {}) {
  const dir = tempDir(t, "mvp-run-");
  const repo = join(dir, "repo");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  put(repo, "README.md", "# Milk\n");
  if (dirtyStart) put(repo, "src/milk.mjs", "// already here\n");
  put(repo, "package.json", `{"type":"module"}\n`);
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "start");
  const start = git(repo, "rev-parse", "HEAD");
  const tasks = TASKS.map((t) => ({ ...t, title: sharedTask && t.id === "T2" ? "Find and share after reopen" : t.title }));
  const plan = { tasks, deferred: [{ title: "Sharing", why: "the pitch says sharing can wait" }], review: [] };
  const files = ["docs/issues/001-save-an-item.md", "docs/issues/002-find-after-reopen.md"];
  put(repo, "docs/plan.json", `${JSON.stringify(plan, null, 2)}\n`);
  files.forEach((f, i) => put(repo, f, ticket(String(i + 1).padStart(3, "0"), tasks[i])));
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "plan: milestone 1");
  const planRev = git(repo, "rev-parse", "HEAD");
  mkdirSync(join(dir, "originals"));
  files.forEach((f) => cpSync(join(repo, f), join(dir, "originals", f.split("/").pop())));

  const build = (i, branch, edit) => {
    const base = git(repo, "rev-parse", "main");
    git(repo, "switch", "-q", "-c", branch, "main");
    edit();
    git(repo, "add", "-A");
    git(repo, "commit", "-q", "-m", `${tasks[i].id}: ${tasks[i].title}`);
    const head = git(repo, "rev-parse", "HEAD");
    git(repo, "switch", "-q", "main");
    if (i < merges) git(repo, "merge", "-q", "--no-ff", head, "-m", `#${i + 1} ${tasks[i].title}`);
    const reviewed = approveWrongHead && i === 0 ? base : head;
    return { id: tasks[i].id, file: files[i], base, head, builder: `builder-${i + 1}`, tests: [{ check: `AC-${i + 1}`, name: i ? "AC-2 finds Buy milk after reopening" : "AC-1 saves Buy milk" }], review: { reviewer: `reviewer-${i + 1}`, head: reviewed, verdict: "approve" } };
  };
  const t1 = build(0, "feat/1-save", () => {
    put(repo, "src/milk.mjs", SAVE);
    put(repo, "test/save.test.mjs", testFile("AC-1 saves Buy milk", 'assert.match(run(env, "add", "Buy milk"), /saved Buy milk/);'));
  });
  const t2 = build(1, "feat/2-find", () => {
    put(repo, "src/milk.mjs", SAVE + FIND);
    put(repo, "test/find.test.mjs", testFile("AC-2 finds Buy milk after reopening", 'run(env, "add", "Buy milk");\n  assert.match(run(env, "find", "milk"), /Buy milk/);'));
  });
  const run = {
    pitch: PITCH, session: "planner-session", startedAt: "2026-12-22T10:00:00Z", endedAt: "2026-12-22T10:40:00Z",
    repo: "repo", start, plan: { rev: planRev, path: "docs/plan.json" }, tickets: [t1, t2],
    readback: { save: ["node", "src/milk.mjs", "add", "Buy milk"], find: ["node", "src/milk.mjs", "find", "milk"], storeEnv: "MILK_STORE", expect: "Buy milk" },
  };
  const write = (r) => writeFileSync(join(dir, "run.json"), JSON.stringify(r, null, 2));
  write(run);
  return { dir, repo, run, write, git: (...a) => git(repo, ...a) };
}
