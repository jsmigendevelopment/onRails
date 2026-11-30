// init [dir]: install the kit into a project for the first time.
import { appendFileSync, lstatSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { NEW_SUFFIX, loadKit } from "./kit.mjs";
import { copyProfileIfMissing } from "./profile.mjs";
import { apply, plan, readProjectManifest, report } from "./sync.mjs";
import { realSystem } from "./system.mjs";

// entry: "idea" or "join", the command to suggest (see start.mjs). Unset: suggest both.
export function init(dir = ".", { kitDir, home, entry, log = console.log } = {}) {
  const projectDir = resolve(dir);
  const kit = loadKit(kitDir);
  const existing = readProjectManifest(projectDir);
  if (existing) {
    log(`The kit (v${existing.kitVersion}) is already installed here. To get v${kit.version}, run: npx onrails update`);
    return 1;
  }
  mkdirSync(projectDir, { recursive: true });
  const actions = plan(projectDir, kit);
  log(`Installing the onRails kit v${kit.version} into ${projectDir}`);
  report(actions, log, ["merge", "offer"]);
  if (!ensureTrustIgnore(projectDir)) {
    log("  Warning: .onrails/trust.local.json is not protected by a Git ignore rule. Add an effective rule before creating the approval file.");
  }
  apply(projectDir, kit, actions);
  if (copyProfileIfMissing(projectDir, { home })) log("  copied your profile to docs/profile.toml");
  log("");
  log(nextSteps(actions, entry).join("\n"));
  return 0;
}

function ensureTrustIgnore(projectDir) {
  const git = realSystem({ projectDir });
  const runGit = (...args) => git.runTool("git", args, { cwd: projectDir, stdio: "ignore", timeout: 15000 }).status;
  const check = () => runGit("check-ignore", "--quiet", "--", ".onrails/trust.local.json");
  const status = check();
  if (status === 0) return true;
  // A new project can install the rule before Git is set up. In an existing repo a fatal check needs attention.
  if (status !== 1 && runGit("rev-parse", "--git-dir") === 0) return false;
  if (!addTrustIgnore(projectDir)) return false;
  return status !== 1 || check() === 0;
}

// A rule beside the approval file takes precedence over the project's root .gitignore.
function addTrustIgnore(projectDir) {
  const dir = join(projectDir, ".onrails");
  const file = join(dir, ".gitignore");
  try {
    const dirEntry = lstatSync(dir, { throwIfNoEntry: false });
    if (dirEntry && !dirEntry.isDirectory()) return false;
    const fileEntry = lstatSync(file, { throwIfNoEntry: false });
    if (fileEntry && !fileEntry.isFile()) return false;
    const rule = "/trust.local.json";
    const text = fileEntry ? readFileSync(file, "utf8") : "";
    if (text.trimEnd().split(/\r?\n/).at(-1) === rule) return true;
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    const sep = text === "" || text.endsWith("\n") ? "" : eol;
    mkdirSync(dir, { recursive: true });
    appendFileSync(file, `${sep}${rule}${eol}`);
    return true;
  } catch {
    // A failure to protect the approval file warns without blocking the rest of init.
    return false;
  }
}

function nextSteps(actions, entry) {
  const has = (path) => actions.some((a) => a.path === path && a.alt);
  const lines = [];
  if (has("AGENTS.md")) {
    lines.push("You already had an AGENTS.md, so the kit's is in AGENTS.onrails.md.");
    lines.push("Type /join (Claude Code) or $join (Codex) and it merges the two.");
  }
  if (has(".codex/config.toml")) lines.push("Your .codex/config.toml was kept. Compare it with .codex/config.onrails.toml.");
  if (actions.some((a) => a.type === "offer")) lines.push(`Files you already had were kept. Compare each with its ${NEW_SUFFIX} copy, then delete the ${NEW_SUFFIX}.`);
  if (lines.length) lines.push("");
  lines.push("Next:");
  lines.push("  1. Open Claude Code or Codex in this folder.");
  if (entry === "join") lines.push("  2. This folder already has files, so type /join (Codex: $join).");
  else if (entry === "idea") lines.push("  2. A new app, so type /idea (Codex: $idea).");
  else lines.push("  2. New app: type /idea (Codex: $idea). Existing repo: type /join (Codex: $join).");
  lines.push("  3. In Codex, mark the project as trusted when asked, so .codex/ loads.");
  return lines;
}
