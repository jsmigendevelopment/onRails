// init [dir]: install the kit into a project for the first time.
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { NEW_SUFFIX, PROJECT_MANIFEST, loadKit } from "./kit.mjs";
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
  const stacks = detectStacks(projectDir);
  log(`Installing the onRails kit v${kit.version} into ${projectDir}`);
  const ignoreFile = join(projectDir, TRUST_IGNORE);
  const hadIgnore = existsSync(ignoreFile);
  const ignored = ensureTrustIgnore(projectDir);
  // The install record and a new trust ignore file are written outside the plan, but they are files init added.
  const extra = [PROJECT_MANIFEST, ...(!hadIgnore && existsSync(ignoreFile) ? [TRUST_IGNORE] : [])];
  report([...actions, ...extra.map((path) => ({ type: "add", path, target: path }))], log, ["merge", "offer"]);
  if (!ignored) {
    log("  Warning: .onrails/trust.local.json is not protected by a Git ignore rule. Add an effective rule before creating the approval file.");
  }
  apply(projectDir, kit, actions);
  if (copyProfileIfMissing(projectDir, { home })) log("  copied your profile to docs/profile.toml");
  log("");
  log([...stackLines(stacks, kit), "", ...nextSteps(actions, entry)].join("\n"));
  return 0;
}

const TRUST_IGNORE = ".onrails/.gitignore";

// The file at the project root that marks each stack. A pack fits a stack when it ships that file.
const STACKS = [
  { file: "package.json", name: "JavaScript or TypeScript" },
  { file: "pyproject.toml", name: "Python" },
  { file: "go.mod", name: "Go" },
  { file: "Cargo.toml", name: "Rust" },
];

function detectStacks(projectDir) {
  return STACKS.filter((s) => lstatSync(join(projectDir, s.file), { throwIfNoEntry: false })?.isFile());
}

// Init never applies a stack pack, so the summary says what it found and what fits, never "applied".
function stackLines(stacks, kit) {
  if (!stacks.length) return [`Stack: none found (looked for ${STACKS.map((s) => s.file).join(", ")}).`];
  const lines = [`Stack: ${stacks.map((s) => `${s.name} (${s.file})`).join(", ")}.`];
  for (const stack of stacks) {
    const packs = Object.keys(kit.packs ?? {}).filter((name) => stack.file in kit.packs[name].files).sort();
    lines.push(packs.length
      ? `  Stack packs that fit ${stack.name}: ${packs.join(", ")}. None was applied: /join picks one.`
      : `  No onRails stack pack exists for ${stack.name}, so none was applied.`);
  }
  return lines;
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
    // Owner-only whatever the umask: the process registry refuses a folder the group can write (#4174).
    mkdirSync(dir, { recursive: true, mode: 0o700 });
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
  lines.push("Still unset (init only installs the kit):");
  lines.push("  - the product interview (the grill)");
  lines.push("  - the check contract: check, lint, typecheck, test, test:e2e and build");
  lines.push("  - the stack pack");
  lines.push("  - the risk dial and the automation level");
  lines.push("");
  lines.push("Next:");
  lines.push("  1. Open Claude Code or Codex in this folder. In Codex, mark the project as trusted when asked, so .codex/ loads.");
  if (entry === "join") lines.push("  2. This folder already has files, so type /join (Codex: $join). It sets up everything above.");
  else if (entry === "idea") lines.push("  2. A new app, so type /idea (Codex: $idea). It sets up everything above.");
  else lines.push("  2. New app: type /idea (Codex: $idea). Existing repo: type /join (Codex: $join). Either sets up everything above.");
  return lines;
}
