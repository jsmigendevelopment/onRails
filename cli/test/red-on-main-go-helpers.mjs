// Throwaway repos and paired runs for the Go discovery tests (#1214): head's evaluator against main's, kept as data.
import assert from "node:assert/strict";
import { closeSync, copyFileSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/pr-review/scripts/red-on-main.mjs", import.meta.url));
const PRELOAD = new URL("./red-on-main-go-preload.mjs", import.meta.url).href;
export const BASE_FILES = ["red-on-main.mjs", "red-on-main-plan.mjs", "red-on-main-tap.mjs"];
export const baseData = (name) => fileURLToPath(new URL(`./fixtures/red-on-main-base/${name}.txt`, import.meta.url));
export const NODE_TEST = 'import { test } from "node:test";\nimport assert from "node:assert/strict";\n';
export const JS = { "test/check.test.mjs": NODE_TEST + 'test("AC-9-1: runs", () => {});\n' };
export const JS_ROW = "| AC-9-1 | green on base | test/check.test.mjs |";
export const REASON = "Go AC tests aren't run yet (#1215)";
const HEADING = "\nGo AC discovery\n\n| AC | On main | Test file |\n| --- | --- | --- |\n";

export const goRow = (ids, path, reason = REASON) => `| ${ids} | cannot-run (${reason}) | ${path} |`;
/** Every line after the Go table's header, so an extra, green or red row fails the comparison. */
export function goRows({ stdout }) {
  const at = stdout.indexOf(HEADING);
  return at === -1 ? [] : stdout.slice(at + HEADING.length).split("\n").filter(Boolean);
}

/** A Git command in a throwaway repo, with no remote and no user configuration. */
export function git(cwd, args, input) {
  let stdin = "ignore";
  if (input !== undefined) {
    const file = join(tmp("onrails input-"), "input");
    writeFileSync(file, input);
    stdin = openSync(file, "r");
  }
  try {
    return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
      cwd, env: safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }), encoding: "utf8", stdio: [stdin, "pipe", "pipe"], timeout: 10_000,
    }).trim();
  } finally {
    if (stdin !== "ignore") closeSync(stdin);
  }
}

function put(dir, files) {
  for (const [name, contents] of Object.entries(files)) {
    const path = join(dir, name);
    if (contents === null) rmSync(path);
    else {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, contents);
    }
  }
}

/** A head branched from main. `stageHead` may add raw index entries; `later` moves main's tip afterwards. */
export function fixture({ base = {}, head = {}, later, stageBase, stageHead } = {}) {
  const dir = tmp("onrails repo π-");
  const commit = (message) => git(dir, ["commit", "--allow-empty", "-qm", message]);
  git(dir, ["init", "-q", "-b", "main"]);
  put(dir, { "package.json": '{"type":"module"}\n', ...base });
  stageBase?.(dir);
  git(dir, ["add", "-A"]);
  commit("base");
  git(dir, ["switch", "-qc", "head"]);
  put(dir, head);
  git(dir, ["add", "-A"]);
  stageHead?.(dir);
  commit("head");
  const sha = git(dir, ["rev-parse", "HEAD"]);
  git(dir, ["reset", "-q", "--hard", "main"]);
  git(dir, ["update-ref", "refs/heads/head", sha]);
  git(dir, ["switch", "-qf", "main"]);
  git(dir, ["clean", "-qfd"]);
  if (later) {
    put(dir, later);
    git(dir, ["add", "-A"]);
    commit("later");
  }
  return { dir, sha };
}

/** A copy of main's evaluator under its own names, fresh for each run. */
function stageBaseScript() {
  const dir = tmp("onrails base-");
  for (const name of BASE_FILES) copyFileSync(baseData(name), join(dir, name));
  return join(dir, BASE_FILES[0]);
}

/** One checked run. With `probe` (rules, shortMs) it is traced, and `calls` lists what it started. */
export function run(f, { script = SCRIPT, refs = ["--head", f.sha, "--base", "main"], cwd = f.dir, bins = [], extra = {}, probe, scratch = tmp("onrails temp π-") } = {}) {
  const log = join(tmp("onrails launch-"), "calls.jsonl");
  const env = safeEnv({ TMPDIR: scratch, TMP: scratch, TEMP: scratch, ...extra,
    ...(probe ? { RED_ON_MAIN_PROBE: JSON.stringify({ rules: [], ...probe, bins, log }) } : {}) }, { bins, cwd });
  const r = spawnSync(process.execPath, [...(probe ? ["--import", PRELOAD] : []), script, ...refs], { cwd, env, timeout: 40_000 });
  assert.ifError(r.error);
  assert.deepEqual(readdirSync(scratch), [], "the temp worktree is gone");
  const calls = probe ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
  return { status: r.status, stdout: r.stdout.toString("utf8"), stderr: r.stderr.toString("utf8"), bytes: r.stdout, calls };
}

/**
 * Head and main's evaluator on the same commits. Asserts the JS bytes, stderr and exit status match; a Go row turns
 * main's 0 into 1, as any cannot-run row does.
 */
export function pair(f, options = {}) {
  const shared = { scratch: tmp("onrails temp π-"), ...options };
  const head = run(f, shared);
  const base = run(f, { ...shared, script: stageBaseScript() });
  const rows = goRows(head);
  assert.deepEqual(goRows(base), [], "main reports no Go row");
  assert.equal(head.stderr, base.stderr);
  assert.equal(head.status, rows.length && base.status === 0 ? 1 : base.status, head.stderr);
  const js = rows.length ? head.bytes.subarray(0, head.bytes.indexOf(HEADING, base.bytes.length)) : head.bytes;
  assert.deepEqual(js, base.bytes);
  return { head, base, rows };
}
