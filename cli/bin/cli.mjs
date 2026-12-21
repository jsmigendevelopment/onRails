#!/usr/bin/env node
// onrails: install and update the onRails kit in a project.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { accountsList } from "../src/accounts.mjs";
import { addPack, listAddons, listPacks } from "../src/add.mjs";
import { bootstrapCheckCli } from "../src/bootstrap-check.mjs";
import { brain } from "../src/brain.mjs";
import { ciLocal } from "../src/ci-local.mjs";
import { claim } from "../src/claim.mjs";
import { releaseReviewCli } from "../src/release-review.mjs";
import { configGet, configShow } from "../src/config.mjs";
import { doctor } from "../src/doctor.mjs";
import { doctorFix } from "../src/fix.mjs";
import { initGlobal } from "../src/global.mjs";
import { offerHomeMove } from "../src/home.mjs";
import { init } from "../src/init.mjs";
import { main as insights } from "../src/insights.mjs";
import { main as runs } from "../src/insights-runs.mjs";
import { main as weekly } from "../src/insights-week.mjs";
import { lesson } from "../src/lesson-check.mjs";
import { libraryInit } from "../src/library-init.mjs";
import { mapRepo } from "../src/map.mjs";
import { main as preflight } from "../src/preflight.mjs";
import { main as procs } from "../src/procs.mjs";
import { profileCopy, profileInit, profileShow } from "../src/profile.mjs";
import { terminalAsk } from "../src/prompt.mjs";
import { signature } from "../src/signature.mjs";
import { entryCommand, offerStart } from "../src/start.mjs";
import { realSystem } from "../src/system.mjs";
import { update } from "../src/update.mjs";
import { updateAll } from "../src/update-all.mjs";
import { versions } from "../src/versions.mjs";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const HELP = `onrails ${version}: install and update the onRails kit

Usage:
  npx onrails init [dir] [--start | --no-start]
                                          install the kit (default: this folder), then offer
                                          to start Claude Code or Codex there with /idea or /join
  npx onrails init --global               copy idea, join, back and afk to ~/.claude/skills
                                          and ~/.agents/skills (never overwrites). The
                                          plugin is the recommended way now: see the README
  npx onrails update [dir] [--dry-run] [--yes] [--remove-workflows]
                                          update to the kit in this CLI version. A repo on ci = "local"
                                          keeps its workflows unless --remove-workflows is given
  npx onrails@latest update [dir] --all [--dry-run] [--yes]
                                          bring everything to the latest: the Claude Code and
                                          Codex plugins, the global entry skills, this project's
                                          kit, then doctor and a before and after summary
  npx onrails release-review --from <kit dir> [--to <kit dir>] [--json] [project dir...]
                                          compare two kit releases once, by their bytes, then list each
                                          project's own update exceptions. Writes nothing; exit 1 when a
                                          copy or bundled file changed without its source
  npx onrails ci local [dir] [--dry-run | --remove-workflows] [--yes]
                                          move this repo off GitHub Actions: turn Actions off, then
                                          open a pull request that removes .github/workflows/ and
                                          writes ci = "local" to docs/stack.md. Use --dry-run to preview
                                          or --remove-workflows to opt in. Asks once below Full
  npx onrails doctor [dir]                check your tools and the kit
  npx onrails doctor [dir] --fix [--yes] [--dry-run]
                                          offer a fix for each problem, run it after a yes
  npx onrails preflight [dir] [--record | --record-local] [--if-changed] [--json] [--mark-read]
                        [--model <id>] [--effort <level>] [--tool <name>]
                                          for agents: probe this session's sandbox (repo, .git, the
                                          registry, GitHub, loopback, a browser, Node) and print one
                                          table with the fix ladder for each failure
  npx onrails bootstrap-check [dir] [--record first_test_deploy|first_smoke_passed]
                                          before the first builder: check main's merge authority, the
                                          GitHub capabilities the loop uses and the test-deploy setup,
                                          and write each milestone reached to docs/bootstrap-receipt.json
  npx onrails ps [dir] [--json]         list the background processes agents started: age, owner,
                                          CPU, memory, and which are stale (owner gone, or past their time)
  npx onrails ps [dir] --stop <id|all|stale|pid> [--yes]
                                          stop them: TERM, then KILL after 5 s. Asks first for a PID
                                          onRails didn't start, or another live session's
  npx onrails accounts [dir]              list the profile's accounts and their config folders
  npx onrails map [dir]                   write docs/map.generated.md: each module under src/ with its
                                          files and lines of code, who imports whom, import cycles and
                                          sideways imports between feature modules (JS and TS only)
  npx onrails brain index [dir] [--rev <commit>] [--against <commit>] [--dry-run] [--json]
                                          write the project brain's private index (.onrails/brain/index.json):
                                          topics, revisions, hashes, replaced decisions, stale claims and
                                          contract consumers, and the rules to reconcile. No model calls
  npx onrails claim <take|beat|check|release> <owner/repo> <number> --holder <id>
                    [--lease <seconds>] [--sha <sha>] [--dir <folder>]
                                          one live job per PR or issue, keyed by number, not head SHA:
                                          take before the first model turn, beat inside the lease (600 s
                                          by default), check before a push. Exit 1 refused or lost
  npx onrails config get <section.key> [dir]
                                          print a setting and the layer it comes from: project
                                          (docs/profile.toml), personal (~/.onrails/profile.toml) or
                                          kit default (the profile template). Prints nothing for a
                                          key that looks like a token, key or secret
  npx onrails config show --resolved [dir]
                                          print every setting, its value and its layer
  npx onrails add <pack> [dir] [--force]  copy a stack pack into the project
  npx onrails add --list                  list the stack packs
  npx onrails add <pack> --list-addons    list a pack's optional add-ons
  npx onrails add <pack>/<addon> [dir] [--force]
                                          copy an add-on's files, print its remaining steps
  npx onrails signature [--theme professional|personal] [--style full|compact] [--markdown]
                        [--write <file>]
                                          print the README signature from the profile's
                                          [me.signature], or put it at the end of <file>
  npx onrails profile init [--yes]        make ~/.onrails/profile.toml
  npx onrails profile show [--file]       print every setting here, like config show --resolved;
                                          --file prints your profile file as it is
  npx onrails profile copy [dir]          copy it into <dir>/docs/profile.toml
  npx onrails research-library init <dir> copy the template research library into <dir>
                                          (then make it a private repo; see the research skill)
  npx onrails lesson check <file> [--project <dir>]
                                          refuse a kit lesson that isn't a closed record of known-safe
                                          values, or one with the project's own terms (the current repo
                                          by default). Reads local files only. Exit 0 accepted, 1 refused
  npx onrails insights [dir | --all <folder>] [--since <yyyy-mm-dd>] [--json <file>]
                                          print where onRails wastes time or quality, from docs/insights/:
                                          review rejections, fix rounds, wasted checks and time per
                                          merge. --all reads every onRails repo under a folder (3 levels)
  npx onrails insights --week [<yyyy-Www>] [dir]
                                          print a week's report from the insights records (last full
                                          week by default): runs, send-backs, sizes, escalations
  npx onrails runs --pr <n> [--brief] | --issue <n> | --day <yyyy-mm-dd> [dir]
                                          print which model did which job, oldest first: model, effort
                                          and time for each run. --brief prints one line for /back
  npx onrails versions --min <x.y.z> [--repos owner/a,owner/b]
                                          print each repo's kit version from the .onrails.json on its
                                          default branch (over gh api) and say ok, behind or unknown.
                                          Without --repos, reads [family] repos in ~/.onrails/config.toml.
                                          Exit 1 when any repo is behind or unknown
  npx onrails writing <resolve-voice|check-prose|check-notes|check-outline> [args...]
  npx onrails figures <check-spec|equivalent|render|check-svg> [args...]
  npx onrails --version | --help

Your own files are never overwritten: the kit's copy goes next to yours as <file>.onrails-new.
Used the CLI before its rename to onRails? Your ~/.ai-dev-workflow folder and the project's
.ai-dev-workflow.json, AGENTS.kit.md and config.kit.toml still work. The CLI offers to move
them to the new names, and --yes moves them. Nothing is deleted without a yes.`;

async function main(argv) {
  if (argv[0] === "writing" || argv[0] === "figures") {
    const { runReferenceTool } = await import("../kit/files/core/.agents/tools/cli.mjs");
    return runReferenceTool(argv);
  }
  // signature has flags that take values, so it reads its own.
  if (argv[0] === "signature" && !argv.includes("--help") && !argv.includes("-h")) return signature(argv.slice(1));
  // preflight reads its own flags too. It is read-only and never offers the home-folder move.
  if (argv[0] === "preflight") return preflight(argv.slice(1));
  // lesson check reads its own flags (--project takes a value). It is read-only and never offers the home-folder move.
  if (argv[0] === "lesson" && !argv.includes("--help") && !argv.includes("-h")) return lesson(argv.slice(1));
  // insights reads its own flags. --week is the weekly report (#381); otherwise the summary (#339). Both only read the records.
  if (argv[0] === "insights" && !argv.includes("--help") && !argv.includes("-h")) return (argv.includes("--week") ? weekly : insights)(argv.slice(1));
  // runs reads its own flags (#129). It only reads the records.
  if (argv[0] === "runs" && !argv.includes("--help") && !argv.includes("-h")) return runs(argv.slice(1));
  // versions reads its own flags (--min and --repos take values) and only reads GitHub (#1786).
  if (argv[0] === "versions" && !argv.includes("--help") && !argv.includes("-h")) return versions(argv.slice(1));
  // brain reads its own flags (--rev and --against take values). It reads git and files only, never a model (#2437).
  if (argv[0] === "brain" && !argv.includes("--help") && !argv.includes("-h")) return brain(argv.slice(1));
  // bootstrap-check reads its own flags (--record takes a value). It writes only docs/bootstrap-receipt.json (#2087).
  if (argv[0] === "bootstrap-check" && !argv.includes("--help") && !argv.includes("-h")) return bootstrapCheckCli(argv.slice(1));
  // claim reads its own flags (--holder, --lease, --sha and --dir take values). Local files only (#2430).
  if (argv[0] === "claim" && !argv.includes("--help") && !argv.includes("-h")) return claim(argv.slice(1));
  // release-review reads its own flags (--from and --to take values). Read-only (#3619).
  if (argv[0] === "release-review" && !argv.includes("--help") && !argv.includes("-h")) return releaseReviewCli(argv.slice(1));
  // ps reads its own flags (--stop takes a value), and asks on the terminal before it stops a PID it didn't record.
  if (argv[0] === "ps" && !argv.includes("--help") && !argv.includes("-h")) {
    const ask = terminalAsk();
    try { return await procs(argv, { ask }); } finally { ask.close(); }
  }
  const flags = new Set(argv.filter((a) => a.startsWith("-")));
  const [command, ...args] = argv.filter((a) => !a.startsWith("-"));
  const known = new Set(["--dry-run", "--force", "--list", "--list-addons", "--fix", "--yes", "-y", "--help", "-h", "--version", "-v",
    "--start", "--no-start", "--global", "--all", "--remove-workflows", "--resolved", "--file"]);
  const unknown = [...flags].filter((f) => !known.has(f));
  if (unknown.length) return fail(`Unknown option: ${unknown.join(" ")}`);
  if (flags.has("--remove-workflows") && !(command === "update" || command === "ci" && args[0] === "local")) return fail("--remove-workflows is only for ci local and update.");

  if (flags.has("--version") || flags.has("-v")) return console.log(version), 0;
  if (flags.has("--help") || flags.has("-h") || !command && !flags.has("--list")) return console.log(HELP), 0;

  const yes = flags.has("--yes") || flags.has("-y");
  const ask = terminalAsk();
  try {
    // doctor and accounts stay read-only: doctor reports the old folder, and doctor --fix offers the move.
    if (COMMANDS.includes(command) && !READ_ONLY.has(command)) await offerHomeMove({ ask, yes });
    return await run(command, args, flags, { ask, yes });
  } finally {
    ask.close();
  }
}

const COMMANDS = ["accounts", "init", "update", "doctor", "profile", "add"];
const READ_ONLY = new Set(["doctor", "accounts"]);

async function run(command, args, flags, { ask, yes }) {
  switch (command) {
    case "accounts": return accountsList(args[0]);
    case "map": return mapRepo(args[0]);
    case "config":
      if (args[0] === "show") return flags.has("--resolved") ? configShow(args[1]) : fail("Use: npx onrails config show --resolved [dir]");
      if (args[0] !== "get") return fail(`Unknown config command: ${args[0] ?? ""} (use get or show --resolved)`);
      return args[1] === undefined ? fail("Name a setting, e.g.: npx onrails config get defaults.risk_dial") : configGet(args[1], args[2]);
    case "init":
      if (flags.has("--global")) return initGlobal();
      if (flags.has("--start") && flags.has("--no-start")) return fail("Use --start or --no-start, not both.");
      return initAndStart(args[0], flags.has("--start") ? true : flags.has("--no-start") ? false : undefined, ask);
    case "update":
      if (flags.has("--all")) return updateAll(args[0], { dryRun: flags.has("--dry-run"), removeWorkflows: flags.has("--remove-workflows"), ask, yes });
      return update(args[0], { dryRun: flags.has("--dry-run"), removeWorkflows: flags.has("--remove-workflows"), ask, yes });
    case "ci":
      if (args[0] !== "local") return fail(`Unknown ci command: ${args[0] ?? ""} (use local)`);
      return ciLocal(args[1], { dryRun: flags.has("--dry-run"), removeWorkflows: flags.has("--remove-workflows"), ask, yes });
    case "doctor":
      if (!flags.has("--fix")) return doctor(args[0]);
      return doctorFix(args[0], { ask, yes, dryRun: flags.has("--dry-run") });
    case "profile": return profile(args, { ask, yes, file: flags.has("--file") });
    case "add":
      if (flags.has("--list")) return listPacks();
      if (flags.has("--list-addons")) {
        if (!args[0]) return fail("Name a pack, e.g.: npx onrails add tanstack-start --list-addons");
        return listAddons(args[0]);
      }
      if (!args[0]) return fail("Name a pack, or run: npx onrails add --list");
      return addPack(args[0], args[1], { force: flags.has("--force") });
    case "research-library":
      if (args[0] !== "init") return fail(`Unknown research-library command: ${args[0] ?? ""} (use init)`);
      return libraryInit(args[1]);
    default: return fail(`Unknown command: ${command ?? ""}`);
  }
}

function profile([sub, dir], { ask, yes, file }) {
  if (sub === "init") return profileInit({ ask, yes });
  if (sub === "show") return file ? profileShow() : configShow(".");
  if (sub === "copy") return profileCopy(dir, { ask, yes });
  return fail(`Unknown profile command: ${sub ?? ""} (use init, show or copy)`);
}

// Install, then offer a fresh agent session. It asks only on a real terminal outside CI.
function initAndStart(dir = ".", start, ask) {
  const cmd = entryCommand(resolve(dir));
  const code = init(dir, { entry: cmd });
  if (code !== 0) return code;
  const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY && !process.env.CI);
  console.log("");
  // The search skips PATH entries inside this project too, not only the current folder (#215).
  return offerStart(resolve(dir), cmd, { start, sys: realSystem({ projectDir: resolve(dir) }), ask, interactive });
}

function fail(message) {
  console.error(`${message}\nRun: npx onrails --help`);
  return 2;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
}
