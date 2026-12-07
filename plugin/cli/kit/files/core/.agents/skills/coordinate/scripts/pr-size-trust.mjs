// The isolated git that pr-size.mjs runs, the one folder it trusts as safe.directory (#432), and the .gitattributes it
// reads through that git. Moved out of pr-size.mjs (#626), which was over the file limit; nothing else changed but
// the strict GIT_CONFIG_COUNT test below. insights-carry.mjs's checkoutOf() trusts the same folder on the same terms
// (#544), through pr-size.mjs's re-export of trustedRoot(). This is a security gate: it may trust less, never more.
import { spawnSync } from "node:child_process";
import { graphqlRefused, recordedBody } from "../../ask/scripts/body-record.mjs";
import { repositoryOwner } from "../../ask/scripts/github-records.mjs";
import { attachEdits } from "../../ask/scripts/edit-data.mjs";
import { isLogin, verifiedCommentText } from "../../ask/scripts/trust.mjs";
import { gh } from "./agent-files.mjs";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

// git never gets a token, and starts nothing the checkout's config names: a command a pull request ran may have
// written that config. Its own variables go too, so none points it at another repo or config file. Paths match by
// case, as GitHub's do, even where `git init` sets core.ignorecase on a case-insensitive disk.
const UNSAFE_ENV = /TOKEN|SECRET|PASSWORD|API_KEY|^GIT_|^GH_|^GITHUB_/i;
const SAFE_GIT = ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "core.attributesFile=/dev/null", "-c", "core.ignorecase=false"];

function safeGitEnv() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !UNSAFE_ENV.test(name)));
  return { ...env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ATTR_NOSYSTEM: "1" };
}

// Equivalent Git restrictions for a helper that starts its own Git reads.
function gitHelperEnv() {
  const root = trustedRoot();
  const safe = [...SAFE_GIT.filter((arg) => arg !== "-c"), ...(root ? [`safe.directory=${root}`] : [])];
  const config = safe.flatMap((arg, i) => {
    const at = arg.indexOf("=");
    return [[`GIT_CONFIG_KEY_${i}`, arg.slice(0, at)], [`GIT_CONFIG_VALUE_${i}`, arg.slice(at + 1)]];
  });
  return { ...safeGitEnv(), GIT_CONFIG_COUNT: String(safe.length), ...Object.fromEntries(config) };
}

// The approved logins, read in a child with the trust.mjs check's isolated git (#225): approvedAccounts reads the
// checkout's index and history, and git in this process would obey the checkout's config and get the token. The list
// comes back on stdout alone.
/** The approved logins, read through trust.mjs in a child with the gate's isolated git. */
export function isolatedAccounts() {
  const trust = new URL("../../ask/scripts/trust.mjs", import.meta.url).href;
  const code = `import { approvedAccounts } from ${JSON.stringify(trust)};\nprocess.stdout.write(JSON.stringify(approvedAccounts(process.env, process.cwd())));`;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    cwd: checkoutRoot(), env: gitHelperEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
  });
  const accounts = result.status === 0 ? JSON.parse(result.stdout) : null;
  if (!Array.isArray(accounts)) throw new Error("Could not read the approved accounts through trust.mjs");
  return accounts;
}

/** Check the PR text while keeping the gate's Git reads isolated. */
export function trustedPullText(repo, pull) {
  const user = pull.user;
  if (!isLogin(user?.login)) return false;
  const owner = repositoryOwner(JSON.parse(gh(`repos/${repo}`)));
  // The owner-only edit check, with no body record: a record needs every approved login, or a newer one is missed.
  if (verifiedCommentText([pull], { owner, accounts: [] }).length) return true;
  const script = fileURLToPath(new URL("../../ask/scripts/trust.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [script, "-", "--owner", owner, "--json"], {
    cwd: checkoutRoot(), env: gitHelperEnv(), encoding: "utf8", input: JSON.stringify(attachEdits(structuredClone(pull), (process.env.GH_HOST || "github.com").toLowerCase())),
  });
  if (result.status !== 0) throw new Error("Could not check the pull request text through trust.mjs");
  const [record] = JSON.parse(result.stdout);
  if (record?.trust === "trusted" || record?.trust === "agent") return true;
  // attachEdits ran the edit check for every author, so the route is set. Where GraphQL was refused with HTTP 403, the
  // newest record from any trusted login in this repository can prove the text (#1691).
  if (!graphqlRefused()) return false;
  const trust = { owner, accounts: isolatedAccounts() };
  return recordedBody(pull, trust, { host: (process.env.GH_HOST || "github.com").toLowerCase(), slug: repo });
}

/** git with SAFE_GIT, no token, and no global or system config or attributes. Its output as text; throws when it fails
 * (the error's `status` is git's exit code). `env` adds variables after the unsafe ones are dropped. `trust` is the
 * one folder the call names safe.directory (#432), `trustedRoot()` unless the caller passes `false`. */
export function git(args, { cwd, input, env: extra = {}, trust = trustedRoot() } = {}) {
  const safe = trust ? ["-c", `safe.directory=${trust}`] : [];
  const r = spawnSync("git", [...SAFE_GIT, ...safe, ...args], {
    cwd, input, encoding: "utf8", maxBuffer: 256 * 1024 * 1024,
    // GIT_CONFIG_NOSYSTEM doesn't cover $(prefix)/etc/gitattributes, which the user owns under Homebrew.
    env: { ...safeGitEnv(), ...extra },
  });
  if (r.status !== 0) throw Object.assign(new Error(`git ${args[0]}: ${String(r.stderr || r.error?.message || `exit ${r.status}`).trim()}`), { status: r.status });
  return r.stdout;
}

/** The folder above this script that holds a `.git` (a folder, or the file of a linked worktree), found without git,
 * which can't open a checkout owned by another user until it is told to trust it. Undefined when there is none. */
function folderWithDotGit() {
  for (let dir = realpathSync(HERE); ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) return dir;
    if (dirname(dir) === dir) return undefined;
  }
}

/** The files git reads for the user's global config, in the order it reads them: GIT_CONFIG_GLOBAL alone when it is set,
 * even empty (then git reads none); else the XDG file, then ~/.gitconfig. An unset or empty HOME lists no file: no home
 * is no user config, never the passwd entry's folder. */
function userConfigFiles() {
  const { GIT_CONFIG_GLOBAL: global, HOME: home, XDG_CONFIG_HOME: xdg } = process.env;
  if (global !== undefined) return global ? [global] : [];
  return home ? [join(xdg || join(home, ".config"), "git", "config"), join(home, ".gitconfig")] : [];
}

/** True only for a GIT_CONFIG_COUNT that is unset, empty or exactly `0`: git reads those as no config from the environment.
 * Any other text is not zero here, whatever Number() makes of it: git dies on " ", `0x0`, `0.0` and `0e0` (#626), so the
 * list stays empty and nothing is trusted. Git also reads `00` and `+0` as zero; this is narrower, and refuses. */
function isZeroCount(count) {
  return count === undefined || count === "" || count === "0";
}

/** The operator's own `safe.directory` list: git itself parses each user config file (`git config --file`, includes
 * followed) from a scratch folder, so no repo is opened and the call stays isolated (GIT_CONFIG_GLOBAL=/dev/null, no
 * trusted folder). An empty entry clears the ones before it, as in git. Exit 1 is a file with no entry (a missing file or a
 * folder too). Any other failure, such as a config line git rejects, lists nothing at all: it fails closed. So does an
 * operator environment that sets git config itself (a GIT_CONFIG_COUNT that isn't zero or empty, GIT_CONFIG_PARAMETERS): git applies it after the
 * files and may clear the list, and the script, which drops every GIT_* variable, can't see what it says. */
function operatorSafeDirectories() {
  const { GIT_CONFIG_COUNT: count, GIT_CONFIG_PARAMETERS: parameters } = process.env;
  if (!isZeroCount(count) || parameters) return [];
  const scratch = mkdtempSync(join(tmpdir(), "onrails-config-"));
  try {
    let listed = [];
    for (const file of userConfigFiles()) {
      let out;
      try {
        // The scratch folder's parent is a ceiling, so git looks for no repo above it.
        out = git(["config", "--file", file, "--includes", "-z", "--get-all", "safe.directory"], { cwd: scratch, trust: false, env: { GIT_CEILING_DIRECTORIES: realpathSync(tmpdir()) } });
      } catch (error) {
        if (error.status === 1) continue;
        return [];
      }
      for (const value of out.split("\0").slice(0, -1)) listed = value === "" ? [] : [...listed, value];
    }
    return listed;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

// The one folder every isolated call names safe.directory (#432), and only when the operator's own global config marks
// it safe: without that config, a safe.directory listed there (a dev container's mounted folder, owned by another
// user) is ignored, and every call fails on ownership. Never `*`, never a folder the operator didn't mark; an unmarked
// checkout owned by another user is refused as before. Worked out once, on the first git call that needs it.
let trustMemo;

/** The folder above the script that holds `.git`, when the operator's list holds exactly that folder, or `*`, which in
 * git means every folder; else undefined. insights-carry.mjs's checkoutOf() trusts the same folder on the same terms (#544). */
export function trustedRoot() {
  if (!trustMemo) {
    const root = folderWithDotGit();
    const listed = root ? operatorSafeDirectories() : [];
    trustMemo = { root: root && (listed.includes(root) || listed.includes("*")) ? root : undefined };
  }
  return trustMemo.root;
}

let checkout;

/** The checkout that holds this script, as git reports it. Its first call, like every later one, names the trusted
 * folder as safe.directory, if there is one. */
export function checkoutRoot() {
  checkout ??= git(["rev-parse", "--show-toplevel"], { cwd: HERE }).trim();
  return checkout;
}

/** The committed .gitattributes files, { path: text }, at `tree` (main's HEAD, or a base commit) in the checkout that
 * holds this script. */
function mainAttributes(tree) {
  const root = checkoutRoot();
  const files = {};
  for (const entry of git(["ls-tree", "-r", "-z", "--full-tree", tree], { cwd: root }).split("\0")) {
    const [, sha, path] = /^100(?:644|755) blob ([0-9a-f]+)\t(.+)$/s.exec(entry) ?? [];
    if (!path || !/(?:^|\/)\.gitattributes$/.test(path)) continue;
    if (path.split("/").some((part) => part === ".." || part.toLowerCase() === ".git")) throw new Error(`main's tree holds an unsafe path: ${path}`);
    files[path] = git(["cat-file", "blob", sha], { cwd: root });
  }
  return files;
}

/** The paths the .gitattributes committed at `tree` mark `linguist-generated`. */
export function generated(paths, tree = "HEAD") {
  return attributed(paths, tree, "linguist-generated");
}

/** The paths the .gitattributes committed at `tree` set `attribute` on. They're copied into an empty repo and checked
 * there, so no info/attributes, global or system attributes file, working folder or head can add to them. */
export function attributed(paths, tree, attribute) {
  if (!paths.length) return new Set();
  const scratch = mkdtempSync(join(tmpdir(), "onrails-attributes-"));
  try {
    const repo = join(scratch, "repo");
    mkdirSync(join(scratch, "no-templates"));
    git(["init", "-q", `--template=${join(scratch, "no-templates")}`, repo]);
    for (const [path, text] of Object.entries(mainAttributes(tree))) {
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), text);
    }
    const out = git(["check-attr", "-z", "--stdin", attribute],{ cwd: repo, input: paths.join("\0") }).split("\0");
    const marked = new Set();
    for (let i = 0; i + 2 < out.length; i += 3) if (out[i + 2] === "set" || out[i + 2] === "true") marked.add(out[i]);
    return marked;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
