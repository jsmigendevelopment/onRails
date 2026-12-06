// #229: the only way a test starts a child. Each call checks the child's env against that spawn's own working folder
// (this process's when none is given), so a relative or empty PATH item is read where the child really starts.
// Same names and arguments as node:child_process; the safe-PATH scan flags a test file that imports that instead.
import * as cp from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { repoRoot } from "../../.agents/skills/ask/scripts/command-for.mjs";
import { GH_FAKE, PATH_KEY, checkFakeGh, checkPath, checkProofs } from "./safe-path-preload.mjs";

// The nearest git checkout at or above dir, as written or by real path, or null: helpers.mjs's checkNoCheckout rule,
// read again at the spawn. A filesystem root never counts.
function checkoutHolding(dir) {
  const paths = [resolve(dir), ...(existsSync(dir) ? [realpathSync(dir)] : [])];
  return paths.map(repoRoot).find((root) => root && dirname(root) !== root) ?? null;
}

/**
 * Throws if a script under test would skip env's fake gh now (#1492). command-for.mjs skips a gh inside a checkout, so
 * a .git made after fakeGh() returns counts, and it judges a PATH entry as written, so the first gh must be named by the
 * fake's own path: a link to it from inside a checkout would be skipped. Returns env.
 */
function checkFakeGhNow(env) {
  const fakeDir = env[GH_FAKE];
  if (!fakeDir) return env;
  const checkout = checkoutHolding(fakeDir);
  if (checkout) throw new Error(`the fake gh in ${fakeDir} is inside a git checkout at ${checkout} (it holds ${join(checkout, ".git")}); the fake gh would be skipped`);
  for (const [key, value] of Object.entries(env)) {
    if (!PATH_KEY.test(key) || typeof value !== "string") continue;
    const first = value.split(delimiter).find((entry) => !isAbsolute(entry) || existsSync(join(entry, "gh")));
    if (first !== undefined && resolve(first) !== resolve(fakeDir)) throw new Error(`${JSON.stringify(first)} on the child's ${key} names the fake gh by another path; a script under test judges it as written`);
  }
  return env;
}

// The options object as node:child_process reads it: the third argument when args is an array, undefined or null
// (#229 review), else the second, when args were left out.
function checked(args, options) {
  const opts = Array.isArray(args) || args == null ? options : args;
  // A URL cwd, which node:child_process takes too, is checked as the folder it names.
  const cwd = opts?.cwd === undefined ? process.cwd() : opts.cwd instanceof URL ? fileURLToPath(opts.cwd) : String(opts.cwd);
  const env = checkFakeGh(checkPath(opts?.env ?? process.env, cwd), cwd);
  checkFakeGhNow(env);
  checkProofs(env, cwd);
}

/** node:child_process spawnSync, after checking the child's env in its own working folder. */
export function spawnSync(command, args, options) {
  checked(args, options);
  return cp.spawnSync(command, args, options);
}

/** node:child_process spawn, after checking the child's env in its own working folder. */
export function spawn(command, args, options) {
  checked(args, options);
  return cp.spawn(command, args, options);
}

/** node:child_process execFileSync, after checking the child's env in its own working folder. */
export function execFileSync(file, args, options) {
  checked(args, options);
  return cp.execFileSync(file, args, options);
}
