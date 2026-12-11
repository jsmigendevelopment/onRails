// `onrails versions` (#1786): each repo's kit version from the .onrails.json on its default branch, read over REST,
// against a minimum. Prints to stdout only: the repo names can be private, so nothing is written anywhere else.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { homeDir } from "./home.mjs";
import { bumpKind } from "./latest.mjs";
import { firstLine } from "./preflight-versions.mjs";
import { parseToml } from "./prose-toml.mjs";
import { realSystem } from "./system.mjs";

const USAGE = `Usage: npx onrails versions --min <x.y.z> [--repos owner/a,owner/b]
Without --repos, the list comes from [family] repos in ~/.onrails/config.toml.`;
const VERSION = /^\d+\.\d+\.\d+$/;
const REPO = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
const GH_TIMEOUT_MS = 30_000;

class UsageError extends Error {}

// --min and --repos, each with its value next to it. Anything else is a usage error.
function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i];
    if (name !== "--min" && name !== "--repos") throw new UsageError(`Unknown option: ${name}`);
    const value = argv[++i];
    if (value === undefined || value.startsWith("-")) throw new UsageError(`${name} needs a value.`);
    opts[name.slice(2)] = value;
  }
  if (!opts.min) throw new UsageError("Give --min <x.y.z>.");
  if (!VERSION.test(opts.min)) throw new UsageError(`--min must be x.y.z, not ${opts.min}.`);
  return opts;
}

// [family] repos from ~/.onrails/config.toml: an array of owner/repo, or one comma-separated string. [] when unset.
function familyRepos(home) {
  let text;
  try {
    text = readFileSync(join(homeDir(home), "config.toml"), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw new UsageError(`Can't read ~/.onrails/config.toml: ${error.message}`);
  }
  let config;
  try {
    config = parseToml(text);
  } catch (error) {
    throw new UsageError(`~/.onrails/config.toml is not valid TOML: ${error.message}`);
  }
  const repos = config.family?.repos;
  if (repos === undefined) return [];
  if (typeof repos === "string") return split(repos);
  if (Array.isArray(repos) && repos.every((r) => typeof r === "string")) return repos.map((r) => r.trim()).filter(Boolean);
  throw new UsageError("[family] repos in ~/.onrails/config.toml must be a list of owner/repo.");
}

const split = (list) => list.split(",").map((r) => r.trim()).filter(Boolean);

// The file's raw text from the default branch, or { why } when gh can't read it.
function readManifest(repo, cwd) {
  const args = ["api", "-H", "Accept: application/vnd.github.raw+json", `repos/${repo}/contents/.onrails.json`];
  const r = realSystem({ projectDir: cwd }).runTool("gh", args, { cwd, encoding: "utf8", timeout: GH_TIMEOUT_MS });
  // When runTool won't start gh, it answers only { error: "gh not run: <why>" }, with no status: that why is the reason.
  if (!("status" in r)) return { why: r.error.message.replace(/^gh not run: /, "") };
  if (r.error) return { why: `gh didn't finish: ${r.error.message}` };
  if (r.status !== 0) return { why: `no .onrails.json, or no access: ${firstLine(r.stderr, 160) || `gh exited ${r.status}`}` };
  return { text: r.stdout };
}

/** One repo's line and whether it passes: `<repo> <version> ok`, `<repo> <version> behind` or `<repo> unknown (<why>)`. */
export function checkRepo(repo, min, { read = readManifest, cwd = process.cwd() } = {}) {
  const unknown = (why) => ({ line: `${repo} unknown (${why})`, ok: false });
  if (!REPO.test(repo)) return unknown("not owner/repo");
  const got = read(repo, cwd);
  if (got.why) return unknown(got.why);
  let kit;
  try {
    kit = JSON.parse(got.text)?.kitVersion;
  } catch {
    return unknown(".onrails.json is not JSON");
  }
  if (typeof kit !== "string" || !VERSION.test(kit)) return unknown(".onrails.json has no x.y.z kitVersion");
  const behind = bumpKind(min, kit) !== null;
  return { line: `${repo} ${kit} ${behind ? "behind" : "ok"}`, ok: !behind };
}

/** The `versions` command. Exit 0 when every repo is at or above --min, 1 when any is behind or unknown, 2 on usage. */
export function versions(argv, { home = homedir(), log = console.log, error = console.error, cwd = process.cwd() } = {}) {
  let opts, repos;
  try {
    opts = parseArgs(argv);
    repos = opts.repos === undefined ? familyRepos(home) : split(opts.repos);
    if (!repos.length) throw new UsageError("Name the repos with --repos, or set [family] repos in ~/.onrails/config.toml.");
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    error(`${err.message}\n${USAGE}`);
    return 2;
  }
  let code = 0;
  for (const repo of repos) {
    const { line, ok } = checkRepo(repo, opts.min, { cwd });
    log(line);
    if (!ok) code = 1;
  }
  return code;
}
