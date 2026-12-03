#!/usr/bin/env node
// Is a newer onRails on npm? (#448) Used by the session-start hook and /back (`line`), the loop (`plan`) and doctor.
//   node latest.mjs line [--report-unavailable] [--root <dir>]
//   node latest.mjs plan --prs <file> [--issues <file>] [--root <dir>]
// One plain GET to npm at most once a day, with a 2-second budget and a cache in ~/.onrails/latest.json.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const REGISTRY = "https://registry.npmjs.org";
const CHANGELOG_URL = "https://raw.githubusercontent.com/jsmigendevelopment/onrails/main/CHANGELOG.md";
export const CHANGELOG_LINK = "https://github.com/jsmigendevelopment/onrails/blob/main/CHANGELOG.md";
const TIMEOUT_MS = 2000, DAY_MS = 24 * 3600e3;
const WINDOW_DAYS = { daily: 1, weekly: 7 };
const VERSION = /^\d+\.\d+\.\d+$/;
const isVersion = (value) => typeof value === "string" && VERSION.test(value);
const UPDATE_BRANCH = /^chore\/\d+-update-onrails$/;
const UPDATE_ISSUE = /^Update onRails to \d+\.\d+\.\d+$/;

// ~/.onrails, or ~/.ai-dev-workflow (its name before the rename) while only that one exists, as notify.mjs reads it.
function homeDir(home) {
  const now = join(home, ".onrails");
  const old = join(home, ".ai-dev-workflow");
  return !existsSync(now) && existsSync(old) ? old : now;
}

// One key from [section]: docs/profile.toml in the project first, then the home profile (the read notify.mjs does).
function setting(root, home, section, key) {
  for (const path of [join(root, "docs", "profile.toml"), join(homeDir(home), "profile.toml")]) {
    let text;
    try { text = readFileSync(path, "utf8"); } catch { continue; } // no profile here: try the next one
    const body = text.split(new RegExp(`^\\[${section}\\]\\s*$`, "m"))[1]?.split(/^\[/m)[0];
    const m = body?.match(new RegExp(`^\\s*${key}\\s*=\\s*("([^"]*)"|[^\\s#]+)`, "m"));
    if (m && (m[2] ?? m[1]) !== "") return m[2] ?? m[1];
  }
  return undefined;
}

/** The [updates] switches: check (daily, weekly or off) and on_full (pr or suggest). An unknown value means the default. */
export function settings(root, home = homedir()) {
  const pick = (key, allowed, fallback) => {
    const value = setting(root, home, "updates", key)?.toLowerCase();
    return allowed.includes(value) ? value : fallback;
  };
  return { check: pick("check", ["daily", "weekly", "off"], "daily"), onFull: pick("on_full", ["pr", "suggest"], "pr") };
}

const parts = (v) => v.split(".").map(Number);

/** "major", "minor" or "patch" when `latest` is newer than `current`, else null (also for anything that isn't x.y.z). */
export function bumpKind(latest, current) {
  if (!VERSION.test(latest ?? "") || !VERSION.test(current ?? "")) return null;
  const [a, b] = [parts(latest), parts(current)];
  const i = [0, 1, 2].find((n) => a[n] !== b[n]);
  return i === undefined || a[i] < b[i] ? null : ["major", "minor", "patch"][i];
}

/** True when the release's own section in the CHANGELOG has a Breaking heading. */
export function hasBreaking(changelog, version) {
  const start = changelog.search(new RegExp(`^## \\[${version.replaceAll(".", "\\.")}\\]`, "m"));
  if (start < 0) return false;
  const rest = changelog.slice(start + 3);
  const end = rest.search(/^## /m);
  return /^#{3,4}\s*\**breaking/im.test(end < 0 ? rest : rest.slice(0, end));
}

const cacheFile = (home) => join(homeDir(home), "latest.json");
// A JSON file's value, or null when it is missing or unreadable: callers treat both as "nothing there".
function readJson(path) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
}
const readCache = (home) => {
  const cache = readJson(cacheFile(home));
  return cache && typeof cache === "object" ? cache : null;
};
function writeCache(home, cache) {
  try {
    mkdirSync(homeDir(home), { recursive: true });
    writeFileSync(cacheFile(home), `${JSON.stringify(cache)}\n`);
    return true;
  } catch { return false; } // a read-only home only costs another check
}

async function hasValidUtf8(res) {
  try { new TextDecoder("utf-8", { fatal: true }).decode(await res.clone().arrayBuffer()); return true; } catch { return false; }
}
// Both requests share one timeout. A changelog failure only leaves its Breaking status unknown.
async function fetchLatest({ registry, changelog, timeoutMs, known }, observed) {
  if (observed) observed.check = "failed";
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const res = await fetch(`${registry}/onrails/latest`, { signal });
    if (!res.ok) return null;
    const utf8 = observed && hasValidUtf8(res);
    const version = (await res.json())?.version;
    // Let the notice await UTF-8 validation without delaying the changelog request.
    if (utf8) observed.ready = utf8.then((valid) => { if (valid) observed.check = isVersion(version) ? "confirmed" : "unconfirmed"; });
    if (!VERSION.test(version ?? "")) return null;
    if (known?.latest === version && typeof known.breaking === "boolean") return { version, breaking: known.breaking };
    const text = await fetch(changelog, { signal }).then((r) => (r.ok ? r.text() : null)).catch(() => null);
    return { version, breaking: text === null ? null : hasBreaking(text, version) };
  } catch {
    return null; // offline, a timeout, a refusing proxy or bad JSON
  }
}

const answer = (cache) => (VERSION.test(cache?.latest ?? "") ? { version: cache.latest, breaking: cache.breaking === true } : null);

/**
 * The latest release as { version, breaking }, or null when it can't be known. Reads the cache while it is fresh (a day, or
 * a week for "weekly"), else asks the registry once and records the try, so a hang costs one wait a day. "off" does nothing.
 */
export async function latestVersion({ home = homedir(), now = Date.now(), check = "daily", registry = REGISTRY, changelog = CHANGELOG_URL, timeoutMs = TIMEOUT_MS } = {}, observed) {
  if (check === "off") return null;
  const cache = readCache(home);
  if (observed) observed.cache = cache;
  const age = now - Date.parse(cache?.checkedAt);
  if (age >= 0 && age < WINDOW_DAYS[check] * DAY_MS) {
    if (observed) observed.marker = cache?.unavailable;
    return answer(cache);
  }
  const got = await fetchLatest({ registry, changelog, timeoutMs, known: cache }, observed);
  const next = got
    ? { checkedAt: new Date(now).toISOString(), latest: got.version, breaking: got.breaking }
    : { checkedAt: new Date(now).toISOString(), latest: cache?.latest ?? null, breaking: cache?.breaking ?? null };
  writeCache(home, next);
  return answer(next);
}

/** The last answer the check kept, however old, and never a request: for doctor, which stays offline. */
export const cachedLatest = (home = homedir()) => answer(readCache(home));

/** Each onRails plugin installed here: [{ label, version }], read from the agents' own install records (as plugin.mjs does). */
export function pluginVersions(home = homedir(), env = process.env) {
  const found = [];
  const claudeRoot = env.CLAUDE_CODE_PLUGIN_CACHE_DIR || join(env.CLAUDE_CONFIG_DIR || join(home, ".claude"), "plugins");
  const claude = readJson(join(claudeRoot, "installed_plugins.json"))?.plugins?.["core@onrails"]?.[0]?.version;
  if (VERSION.test(claude ?? "")) found.push({ label: "Claude Code", version: claude });
  const codexDir = join(env.CODEX_HOME || join(home, ".codex"), "plugins", "cache", "onrails", "or");
  const folders = existsSync(codexDir) ? readdirSync(codexDir) : [];
  const codex = folders.filter((v) => VERSION.test(v)).sort((a, b) => (bumpKind(a, b) ? -1 : 1)).at(0);
  if (codex) found.push({ label: "Codex", version: codex });
  return found;
}

/** The repo's kit version from .onrails.json (or .ai-dev-workflow.json, its name before the rename), else null. */
export function kitVersion(root) {
  const manifest = readJson(join(root, ".onrails.json")) ?? readJson(join(root, ".ai-dev-workflow.json"));
  return manifest?.kitVersion ?? null;
}

/** The one line to show, or "" when nothing is behind. latest: { version, breaking }; plugins: [{ label, version }]. */
export function updateLine({ latest, kit = null, plugins = [] }, { printable = () => true, unnamed = "" } = {}) {
  const have = [kit && { label: "this repo has", version: kit },
    ...plugins.map(({ label, version }) => ({ label: `the ${label} plugin`, version }))].filter(Boolean);
  const bumps = have.map(({ version }) => bumpKind(latest.version, version));
  if (!bumps.some(Boolean)) return "";
  if (!printable(latest.version)) return unnamed;
  const shown = have.filter(({ version }) => printable(version)).map(({ label, version }) => `${label} ${version}`);
  const where = shown.length ? ` (${shown.join(", ")})` : "";
  if (bumps.includes("major")) {
    return `onRails ${latest.version} is a major release${where}. It may break things: read ${CHANGELOG_LINK} first, then run /update.`;
  }
  if (latest.breaking) return `onRails ${latest.version} is out${where} and its changelog has a Breaking section: ${CHANGELOG_LINK}. Run /update to get it.`;
  return `onRails ${latest.version} is out${where}. Run /update to get it.`;
}

/** The open update pull request's branch, or null. prs: GitHub's list (head.ref, or headRefName from gh pr list). */
export function openUpdatePr(prs) {
  return prs.map((p) => p?.head?.ref ?? p?.headRefName).find((ref) => UPDATE_BRANCH.test(ref ?? "")) ?? null;
}

/** The number of the open issue "Update onRails to <version>" the loop files for an update, or null. */
export function openUpdateIssue(issues) {
  return issues.find((i) => UPDATE_ISSUE.test(i?.title ?? ""))?.number ?? null;
}

/**
 * What Full does about the latest release: "pr" (open one update pull request), "wait" (an update pull request or its
 * issue is open or authorship is unresolved, so never a second), "suggest" (a major version, a level below Full, or on_full = "suggest": say it, and a
 * major also gets an FYI) or "none" (nothing newer).
 */
export function plan({ latest, kit, level, onFull = "pr", prs = [], issues = [], unresolved = false }) {
  const bump = bumpKind(latest, kit);
  if (!bump) return { action: "none" };
  const out = { version: latest, bump, fyi: bump === "major" };
  if (bump === "major" || level !== "full" || onFull !== "pr") return { action: "suggest", ...out };
  const [branch, issue] = [openUpdatePr(prs), openUpdateIssue(issues)];
  return branch || issue || unresolved ? { action: "wait", ...(branch && { pr: branch }), ...(issue && { issue }), ...out } : { action: "pr", ...out };
}

// The automation level in docs/stack.md ("- **Level:** full"), read as agent-files.mjs and notify.mjs read it.
function automationLevel(root) {
  try { return readFileSync(join(root, "docs", "stack.md"), "utf8").match(/\*\*Level:\*\*\s*`?([a-z-]+)/i)?.[1].toLowerCase() ?? "recommended"; } catch { return "recommended"; }
}

// A list from `gh api ... --paginate --slurp` (a list of pages) or a plain list, as one flat list. Anything else throws.
function readList(path) {
  const data = JSON.parse(readFileSync(path ?? "", "utf8"));
  if (!Array.isArray(data)) throw new TypeError("not a list");
  return data.flat();
}

// The source CLI has no kit directory until it is bundled. A shipped CLI uses its bundled core.
async function readPlanLists(root, prs, issues) {
  const installed = import.meta.url.endsWith("/update/scripts/latest.mjs");
  const cli = import.meta.url.endsWith("/src/latest.mjs");
  const core = "kit/files/core/.agents/skills/ask/scripts";
  const paths = installed ? ["../../ask/scripts", `../../../cli/${core}`]
    : cli ? ["../../.agents/skills/ask/scripts", `../${core}`] : ["../.agents/skills/ask/scripts"];
  const helpers = paths.map((path) => new URL(`${path}/github-records.mjs`, import.meta.url));
  const helper = helpers.find((url) => existsSync(url)) ?? helpers[0];
  const { checkoutTrust, trustedAuthor, trustedText } = await import(helper.href);
  const trust = checkoutTrust(root);
  const verified = prs.filter((pr) => trustedAuthor(pr, trust));
  // If the owner is unknown, an unverified record could be theirs. Hold without naming its branch.
  return { prs: verified, issues: issues.filter((issue) => trustedText(issue, trust)),
    unresolved: !trust.owner && verified.length < prs.length };
}

// One pass over the arguments (#1173): --root takes the next one whatever it looks like, --prs and --issues too unless it is --root.
function parseOptions(argv) {
  const rootAt = argv.indexOf("--root"), values = {};
  let report = false;
  for (let i = 1; i < argv.length; i++) {
    const name = argv[i], takes = name === "--root" || i + 1 !== rootAt;
    if (name === "--report-unavailable") report = true;
    else if (["--root", "--prs", "--issues"].includes(name)) {
      values[name] ??= takes ? argv[i + 1] : undefined;
      i += takes ? 1 : 0;
    }
  }
  return { values, report };
}
const printable = (value) => isVersion(value) && value.length <= 64;
const OUTAGE = "onRails update check: could not reach npm for the latest version.";
const UNKNOWN = "onRails update check: the cached npm check outcome is unknown.";
const UNCONFIRMED = "onRails update check: npm did not confirm a release.";

// Keep the fixed outcome available even when installed versions or the formatter cannot be loaded.
async function updateNotice(read, installed) {
  const observed = { check: "not run" };
  const latest = await read(observed).catch(() => null);
  await observed.ready;
  const { check, marker, cache } = observed;
  let note = "";
  if (check === "failed" || (check === "not run" && marker === true)) note = OUTAGE;
  else if (check === "unconfirmed") note = UNCONFIRMED;
  else if (check === "not run" && marker !== false) note = UNKNOWN;
  const known = note && printable(cache?.latest) ? `Last known release: onRails ${cache.latest}.` : "";
  const fallback = known ? `${note} ${known}` : note;
  const release = check === "confirmed" ? latest ?? {} : { version: cache?.latest, breaking: cache?.breaking === true };
  const { formatReport } = await import("./latest-report.mjs").catch(() => ({}));
  try { return formatReport?.({ note, known, release, installed: isVersion(release.version) ? installed() : {}, printable, updateLine }) ?? fallback; }
  catch { return fallback; } // Display errors still leave the observed outcome visible.
}

/** The command line. Returns the exit code; `line` is always 0. */
export async function main(argv, env = process.env, log = console.log) {
  const { values, report: reportAsked } = parseOptions(argv);
  const root = values["--root"] ?? env.CLAUDE_PROJECT_DIR ?? process.cwd();
  const home = homedir();
  const clock = Date.parse(env.ONRAILS_NOW ?? "");
  const switches = settings(root, home);
  const read = (observed) => latestVersion({
    home, check: switches.check, now: Number.isFinite(clock) ? clock : Date.now(),
    registry: (env.ONRAILS_REGISTRY ?? REGISTRY).replace(/\/$/, ""), changelog: env.ONRAILS_CHANGELOG_URL ?? CHANGELOG_URL,
  }, observed);
  if (argv[0] === "plan") {
    let prs, unresolved, issues = [];
    try {
      prs = readList(values["--prs"]);
      if ("--issues" in values) issues = readList(values["--issues"]);
      ({ prs, issues, unresolved } = await readPlanLists(root, prs, issues));
    } catch (error) {
      // Never guess: without the lists we can't tell that no update is already open, so a second one could follow.
      console.error(`latest.mjs: can't read the open pull requests or issues (${error.code ?? error.message}). Pass --prs <file> with GitHub's open list.`);
      return 2;
    }
    const latest = await read();
    log(JSON.stringify(plan({ latest: latest?.version, kit: kitVersion(root), level: automationLevel(root), onFull: switches.onFull, prs, issues, unresolved })));
    return 0;
  }
  if (argv[0] === "line") {
    const installed = () => ({ kit: kitVersion(root), plugins: pluginVersions(home, env) });
    const report = reportAsked && switches.check !== "off";
    const latest = report ? null : await read();
    const text = report ? await updateNotice(read, installed) : latest ? updateLine({ latest, ...installed() }) : "";
    if (text) log(text);
    return 0;
  }
  console.error("Usage: latest.mjs line [--report-unavailable] [--root <dir>] | plan --prs <file> [--issues <file>] [--root <dir>]");
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, () => { process.exitCode = process.argv[2] === "line" ? 0 : 1; });
}
