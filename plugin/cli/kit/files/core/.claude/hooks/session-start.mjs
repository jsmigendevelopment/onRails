#!/usr/bin/env node
// SessionStart hook for Claude Code (.claude/settings.json) and Codex (.codex/hooks.json):
// give every new session the project's state up front. Local files and git only, and no
// GitHub API calls; the one exception is the daily check for a newer onRails (latest.mjs).
// Prints plain text to stdout, which both tools add to the session's context.
// Reads the hook's stdin only for its source (#2415). Never fails the session.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Claude Code sets CLAUDE_PROJECT_DIR. Codex runs hooks in the session's folder, which
// may be a subfolder, so climb to the git root.
const start = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const gitIn = (cwd, args) => { try { return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; } };
const root = gitIn(start, ["rev-parse", "--show-toplevel"]) || start;
const read = (p) => { try { return readFileSync(join(root, p), "utf8"); } catch { return null; } };
const git = (args) => gitIn(root, args);

const out = ["## Project state (from the session-start hook)"];

// .ai-dev-workflow.json is the record's name before the rename to onRails.
const manifest = read(".onrails.json") ?? read(".ai-dev-workflow.json");
if (manifest) { try { out.push(`- Kit: v${JSON.parse(manifest).kitVersion}`); } catch {} }

// One line when a newer onRails is on npm (#448). The check reads its own daily cache, makes at most one request a
// day, gives up after 2 seconds and prints nothing when it can't reach npm. [updates] check = "off" turns it off.
const latest = join(root, ".agents/skills/update/scripts/latest.mjs");
if (existsSync(latest)) {
  const r = spawnSync(process.execPath, [latest, "line", "--root", root], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2500 });
  if (r.stdout?.trim()) out.push(`- ${r.stdout.trim()}`);
}

const branch = git(["branch", "--show-current"]);
if (branch) {
  const dirty = git(["status", "--porcelain"]).split("\n").filter(Boolean).length;
  out.push(`- Branch: ${branch}${dirty ? `, ${dirty} uncommitted file(s)` : ", clean"}`);
  const last = git(["log", "-1", "--format=%cr: %s"]);
  if (last) out.push(`- Last commit: ${last}`);
}

// The "defaults to confirm" note is true only when the profile sets [defaults] (#1144). The strict reader refuses
// anything it can't parse, and then the line says only that a profile exists.
if (existsSync(join(root, "docs/profile.toml"))) {
  let setsDefaults = false;
  try {
    const { parseToml } = await import(new URL("../../.agents/skills/research/scripts/prose-toml.mjs", import.meta.url).href);
    const defaults = parseToml(read("docs/profile.toml") ?? "").defaults;
    setsDefaults = defaults !== null && typeof defaults === "object" && Object.keys(defaults).length > 0;
  } catch { /* a missing reader or an unreadable profile claims no defaults */ }
  out.push(`- Profile: docs/profile.toml${setsDefaults ? " (defaults to confirm, not ask)" : ""}`);
}

const state = read("docs/state.md");
if (state) {
  out.push("", "### docs/state.md", state.split("\n").slice(0, 30).join("\n").trim());
  out.push("", "For the full report (what merged, what's waiting, who else is working), use the `back` skill.");
} else if (existsSync(join(root, "kickoff"))) {
  out.push("- A kickoff is in progress in kickoff/. Use the `back` skill to resume it.");
} else {
  out.push("- No docs/state.md yet. New app: the `idea` skill. Existing repo: the `join` skill.");
}

process.stdout.write(out.join("\n") + "\n");

// After a resume, a /clear or a compaction, the rules, decisions and open rows again (#2415). A pilot: the root
// AGENTS.md line is the main path, so a client without the hook loses nothing. reload.mjs only reads, and its output
// is quoted data under a 4 KiB cap. The hook's stdin names the source; a terminal or no JSON means a plain start.
const source = (() => { try { return process.stdin.isTTY ? "" : JSON.parse(readFileSync(0, "utf8")).source; } catch { return ""; } })();
const reload = join(root, ".agents/skills/ask/scripts/reload.mjs");
if (["resume", "clear", "compact"].includes(source) && existsSync(reload)) {
  const role = /^(planner|builder|reviewer|coordinator)$/.test(process.env.ONRAILS_ROLE ?? "") ? process.env.ONRAILS_ROLE : "any";
  const r = spawnSync(process.execPath, [reload, "--role", role, "--max-bytes", "4096"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10000 });
  if (r.status === 0 && r.stdout?.trim()) process.stdout.write(`\n${r.stdout.trim()}\n`);
}

// Background processes an ended session left running (#126): the registry lists them, so this session stops them.
const procs = join(root, ".agents/skills/ask/scripts/procs.mjs");
if (existsSync(procs)) {
  const r = spawnSync(process.execPath, [procs, "session-start"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 8000 });
  if (r.stdout?.trim()) process.stdout.write(`\n${r.stdout.trim()}\n`);
}

// The kit's commit-msg and pre-push hooks (#1796), written into this clone once; it prints only what it changed.
const gitHooks = join(root, ".agents/skills/coordinate/scripts/git-hooks.mjs");
if (existsSync(gitHooks)) {
  const r = spawnSync(process.execPath, [gitHooks, "install"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 });
  if (r.stdout?.trim()) process.stdout.write(`\n${r.stdout.trim()}\n`);
}

// Opt-in work log (writes only if the profile turns it on; never inside the repo).
const worklog = join(root, ".agents/skills/afk/scripts/worklog.mjs");
if (existsSync(worklog)) spawnSync(process.execPath, [worklog, "log", "session-start"], { cwd: root, stdio: "ignore", timeout: 3000 });
