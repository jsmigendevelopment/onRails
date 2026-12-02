import assert from "node:assert/strict";
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawn, spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

export const SCRIPT = fileURLToPath(new URL("../../.agents/skills/pr-review/scripts/red-on-main.mjs", import.meta.url));
const PRELOAD = fileURLToPath(new URL("./red-on-main-preload.mjs", import.meta.url));
export const NODE_TEST = 'import { test } from "node:test";\nimport assert from "node:assert/strict";\n';
export const JS = { "test/check.test.mjs": NODE_TEST + 'test("AC-9-1: runs", () => {});\n' };
export const JS_ROW = "| AC-9-1 | green on base | test/check.test.mjs |";
export const GO_REASON = "Go AC tests aren't run yet (#1215)";
const REPO = fileURLToPath(new URL("../../", import.meta.url));
const MAIN = "1b4409c54ac0424b446c773363a28f224e6e489b";
let baseScript = process.env.ONRAILS_RED_ON_MAIN_BASE;
const GO_HEADING = "\nGo AC discovery\n";
const TABLE_HEADER = ["| AC | On main | Test file |", "| --- | --- | --- |"];

export const goRow = (ids, path, reason = GO_REASON) => `| ${ids} | cannot-run (${reason}) | ${path} |`;
export function goRows({ stdout }) {
  const start = stdout.indexOf(GO_HEADING);
  if (start === -1) return [];
  return stdout.slice(start + GO_HEADING.length).split("\n")
    .filter((line) => line.startsWith("|") && !TABLE_HEADER.includes(line));
}

function readGit(cwd, args, input, env = safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" })) {
  let stdin = "ignore";
  if (input !== undefined) {
    const file = join(tmp("onrails git input-"), "input");
    writeFileSync(file, input);
    stdin = openSync(file, "r");
  }
  try {
    return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
      cwd, env, encoding: "utf8", stdio: [stdin, "pipe", "pipe"], timeout: 10_000,
    });
  } finally {
    if (stdin !== "ignore") closeSync(stdin);
  }
}

/** A Git command in a throwaway repo, with a checked child PATH and no remote. */
export const git = (cwd, args, input) => readGit(cwd, args, input).trim();

function mainEvaluator() {
  if (baseScript) return baseScript;
  // Pin the reviewed main revision so parity runs offline and its reference cannot change with this branch.
  const dir = tmp("onrails main evaluator-");
  for (const name of ["red-on-main.mjs", "red-on-main-plan.mjs", "red-on-main-tap.mjs"]) {
    const source = readGit(REPO, ["show", `${MAIN}:.agents/skills/pr-review/scripts/${name}`], undefined, safeEnv());
    writeFileSync(join(dir, name), source);
  }
  baseScript = join(dir, "red-on-main.mjs");
  return baseScript;
}

/** Writes or deletes fixture files before the fixture's next commit. */
export function put(dir, files) {
  for (const [name, contents] of Object.entries(files)) {
    const path = join(dir, name);
    if (contents === null) rmSync(path);
    else {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, contents);
    }
  }
}

/** Branches a head from main, with an optional independent change at the tip of main. */
export function fixture({ base = {}, head = {}, later = {}, stageHead } = {}) {
  const dir = tmp("onrails repo π-");
  git(dir, ["init", "-q", "-b", "main"]);
  put(dir, { "package.json": '{"type":"module"}\n', ...base });
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "base"]);
  git(dir, ["switch", "-qc", "head"]);
  put(dir, head);
  git(dir, ["add", "-A"]);
  stageHead?.(dir);
  git(dir, ["commit", "--allow-empty", "-qm", "head"]);
  const sha = git(dir, ["rev-parse", "HEAD"]);
  // Raw index entries may not have a native filesystem spelling.
  if (stageHead) git(dir, ["reset", "--mixed", "main"]);
  git(dir, ["switch", "-q", "main"]);
  if (stageHead) git(dir, ["update-ref", "refs/heads/head", sha]);
  if (Object.keys(later).length) {
    // Reset tracked files and remove the head's untracked files before changing main.
    git(dir, ["reset", "--hard", "main"]);
    git(dir, ["clean", "-fd"]);
    put(dir, later);
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-qm", "later"]);
  }
  return { dir, sha };
}

/** Builds the launch for the entry point or an archived copy of main. */
export function launch(f, options = {}) {
  const { script = SCRIPT, refs = ["--head", f.sha, "--base", "main"], args = [], cwd = f.dir,
    config, bins = [], extra = {}, scratch = tmp("onrails temp π-") } = options;
  const log = join(tmp("onrails launch-"), "calls.jsonl");
  const env = safeEnv({ TMPDIR: scratch, TMP: scratch, TEMP: scratch, ...extra,
    ...(config ? { RED_ON_MAIN_PROBE: JSON.stringify({ ...config, bins, log, script }) } : {}) }, { bins, cwd });
  return { argv: [...(config ? ["--import", PRELOAD] : []), script, ...refs, ...args], env, cwd, scratch, log };
}

/** Reads the fixture log after the checked subprocess or subprocess group finishes. */
export function calls(log) {
  return readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

/** Runs the entry point with a finite deadline and checks its temp container was cleaned. */
export function run(f, options) {
  const { argv, env, cwd, scratch, log } = launch(f, options);
  const result = spawnSync(process.execPath, argv, { cwd, env, stdio: ["ignore", "pipe", "pipe"], timeout: 20_000 });
  assert.ifError(result.error);
  assert.deepEqual(readdirSync(scratch), []);
  return { ...result, stdout: result.stdout.toString("utf8"), stderr: result.stderr.toString("utf8"), stdoutBytes: result.stdout, scratch, log };
}

/** Starts the entry point for signal tests through the same checked child helper. */
export function start(f, options) {
  const { argv, env, cwd, scratch, log } = launch(f, options);
  const child = spawn(process.execPath, argv, { cwd, env });
  return { child, scratch, log };
}

/** Uses the same fixture commits for the archived main and the rebuilt evaluator. */
export function pair(f, options) {
  const shared = { scratch: tmp("onrails temp π-"), ...options };
  const head = run(f, shared);
  const base = run(f, { ...shared, script: mainEvaluator() });
  assert.equal(head.status, base.status, head.stderr);
  assert.equal(head.stderr, base.stderr);
  const heading = head.stdoutBytes.indexOf(GO_HEADING, base.stdoutBytes.length);
  const js = heading === -1 ? head.stdoutBytes : head.stdoutBytes.subarray(0, heading);
  assert.equal(js.toString("utf8"), base.stdout);
  assert.deepEqual(js, base.stdoutBytes);
  assert.deepEqual(goRows(base), []);
  return { head, base };
}
