// The harness tests' shared setup: a fake `claude` on PATH prints canned stream-json, so nothing calls a model.
// Needs the bundled kit for the "with" arm: run `cd cli && npm run bundle` first.
import { after } from "node:test";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

export const KIT = JSON.parse(readFileSync(new URL("../../cli/package.json", import.meta.url), "utf8")).version;
export const KIT_RE = KIT.replaceAll(".", "\\.");

export const RUN = fileURLToPath(new URL("../run.mjs", import.meta.url));
const FAKE = fileURLToPath(new URL("./fake-claude.mjs", import.meta.url));
export const TEST_SCENARIOS = fileURLToPath(new URL("./scenarios", import.meta.url));
export const skipWin = process.platform === "win32" ? "the fake claude is a shebang script" : false;

// Every folder setup() makes is removed when the test file that imports this one ends, so a run leaves nothing in
// TMPDIR (#142).
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

/** A temp bin folder holding the fake as `claude`, plus its plan. Returns a runner. The runs keep the machine's HOME
 * (AC-1348-1 asserts it) unless `opts.ownHome` is set: then HOME and USERPROFILE are a folder inside `root`, removed
 * with it, for a plan whose bash steps run a real procs.mjs that would write the real ~/.onrails (#1974). */
export function setup(plan, extraEnv = {}, opts = {}) {
  const root = mkdtempSync(join(tmpdir(), "evals-test-"));
  made.push(root);
  const bin = join(root, "bin");
  mkdirSync(bin);
  copyFileSync(FAKE, join(bin, "claude"));
  chmodSync(join(bin, "claude"), 0o755);
  writeFileSync(join(bin, "plan.json"), JSON.stringify(plan));
  const results = join(root, "results");
  const noLogin = join(root, "no-login");
  mkdirSync(noLogin);
  const home = opts.ownHome ? join(root, "home") : null;
  if (home) mkdirSync(home);
  const run = (...args) => {
    // An empty config folder, so even a real claude found by mistake has no login and can't spend (#1348).
    const env = { ...process.env, ...extraEnv, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CONFIG_DIR: noLogin };
    if (home) Object.assign(env, { HOME: home, USERPROFILE: home });
    return spawnSync(process.execPath, [RUN, "--results-dir", results, ...args], { encoding: "utf8", env, timeout: 120_000 });
  };
  const resultsFile = () => {
    const file = readdirSync(results).find((f) => f.endsWith(".json"));
    return JSON.parse(readFileSync(join(results, file), "utf8"));
  };
  const calls = () => readFileSync(join(bin, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  return { root, run, results, resultsFile, calls };
}

/** setup, with its temp folder removed as soon as the test ends, not the file. The tests that loop over many runs use it. */
export function cleanSetup(t, plan, extraEnv, opts) {
  const s = setup(plan, extraEnv, opts);
  t.after(() => rmSync(s.root, { recursive: true, force: true }));
  return s;
}
