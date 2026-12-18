#!/usr/bin/env node
// The permission mode for a Claude Code session the kit starts (#2363), and the report of one stalled on a prompt.
//   node session-mode.mjs mode       the mode: auto, the profile's opt-out, or `own` (no flag: the person's own mode)
//   node session-mode.mjs args       the flag words for `claude`: `--permission-mode <mode>`, or nothing for `own`
//   node session-mode.mjs launch --link <url> --attempt <id> <generation> -- claude <args>...
//       dispatches the pending row with its mode, then starts claude with the mode's flags and the session's env.
//       For a new launch without an existing row, use ledger add's field=value pairs in place of --attempt and its values.
//       The coordinator starts every Claude Code session this way (builder, reviewer, PM, research helper, CTO), with
//       the pending row or `ledger.mjs add` fields. It adds no permission flag of its own: no bypassPermissions,
//       --dangerously-skip-permissions, --allowedTools or --settings. A session the person started keeps its mode.
//       Its row is the launch's ledger row: don't add another. Exit 2 starts nothing: send one ⏳ decision.
//   node session-mode.mjs hook       Notification hook: a kit-started session's permission prompt is recorded
//   node session-mode.mjs stalled [--json]   one line per kit-started session waiting on a prompt for 10 min; exit 1.
//       Each sweep runs it and posts each line as an ℹ️ FYI with its link, then answers the prompt or restarts the job.
// Full and Recommended (the Level line in docs/stack.md) start in auto. Hands-on, custom, a missing line or a missing
// file pass no flag, so a level below the one that allows auto never gets it. `permission_mode` under [sessions] in
// docs/profile.toml is the opt-out, and wins on Full and Recommended. bypassPermissions is never a mode here: auto
// keeps Claude Code's classifier running, bypass would switch it off. A bad opt-out is exit 2 and prints no flag.
// A session counts as kit-started only when its launcher set ONRAILS_SESSION_MODE, so a session the person started by
// hand is never recorded. ONRAILS_SESSION_LINK is the issue or pull request it works on, the link the report gives.
// launch checks dispatch before it starts anything. It passes the board's
// project name as ONRAILS_SESSION_PROJECT, so the Notification hook records prompts where the sweep reads them.
// It finds claude before it writes the row, so a claude that can't start leaves no row either.
// Every command takes --project <name>. ONRAILS_NOW sets the clock, for tests.
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseToml } from "../../writing-for-people/scripts/prose-toml.mjs";
import { automationLevel } from "./automation-level.mjs";
import { commandFor } from "./command-for.mjs";
import { utc } from "./orphans.mjs";

/** The modes an opt-out may name: every Claude Code mode but bypassPermissions. */
export const MODES = ["auto", "default", "acceptEdits", "plan", "dontAsk"];
const AUTO_LEVELS = ["full", "recommended"];
const STALL = 10 * 60e3;
// A prompt older than this is a session that ended while it waited, not one to wake.
const FORGET = 24 * 3600e3;
// The transcript can be flushed a moment after the notification: writes this close to it aren't activity.
const GRACE = 5e3;

const refuse = (message) => Object.assign(new Error(message), { exit: 2 });

/** The mode for a kit-started session, from the texts of docs/stack.md and docs/profile.toml (null when missing). */
export function sessionMode({ stack, profile }) {
  if (!AUTO_LEVELS.includes(stack === null ? undefined : automationLevel(stack))) return "own";
  if (profile === null) return "auto";
  let parsed;
  try {
    parsed = parseToml(profile);
  } catch (e) {
    throw refuse(`docs/profile.toml can't be read (${e.message}), so the [sessions] permission_mode opt-out is unknown`);
  }
  const optOut = parsed?.sessions?.permission_mode;
  if (optOut === undefined) return "auto";
  if (!MODES.includes(optOut)) throw refuse(`[sessions] permission_mode is one of ${MODES.join(", ")}, not ${JSON.stringify(optOut)}`);
  return optOut;
}

/** The `claude` flag words for a mode: none for `own`. */
export function launchArgs(mode) {
  if (mode === "own") return [];
  if (!MODES.includes(mode)) throw refuse(`not a mode: ${mode}`);
  return ["--permission-mode", mode];
}

const readText = (file) => (existsSync(file) ? readFileSync(file, "utf8") : null);

/** The board folder's prompt-wait file for this project, beside its ledger (`board.mjs path`). */
function waitsFile(project) {
  const board = fileURLToPath(new URL("./board.mjs", import.meta.url));
  const args = [board, "path", ...(project ? ["--project", project] : [])];
  const { events } = JSON.parse(execFileSync(process.execPath, args, { encoding: "utf8" }));
  return resolve(dirname(events), `${basename(events, ".events.jsonl")}.prompt-waits.jsonl`);
}

/** One line of plain text, or null: no control character reaches the sweep's report. */
const line = (value) => (typeof value === "string" && value && !/[\u0000-\u001f\u007f]/.test(value) ? value : null);

/** Records a kit-started session's permission prompt. Anything else, it ignores. */
function hook(raw, env, file, now) {
  if (!env.ONRAILS_SESSION_MODE) return;
  const input = JSON.parse(raw);
  if (input.notification_type !== "permission_prompt") return;
  const link = line(env.ONRAILS_SESSION_LINK);
  appendFileSync(file, `${JSON.stringify({
    at: new Date(now).toISOString(),
    session: line(input.session_id) ?? "unknown",
    transcript: line(input.transcript_path),
    cwd: line(input.cwd),
    link: link && /^https?:\/\/\S+$/.test(link) ? link : null,
    mode: MODES.includes(env.ONRAILS_SESSION_MODE) ? env.ONRAILS_SESSION_MODE : "unknown",
  })}\n`);
}

/** When the session last wrote its transcript, or null when it can't be read. */
function lastActive(transcript) {
  if (!transcript) return null;
  return statSync(transcript, { throwIfNoEntry: false })?.mtimeMs ?? null;
}

/** The newest prompt of each session that has waited 10 minutes with no activity since. */
export function stalledWaits(text, now) {
  const latest = new Map();
  for (const row of text.split("\n")) {
    if (!row) continue;
    const wait = JSON.parse(row);
    if (Date.parse(wait.at) >= Date.parse(latest.get(wait.session)?.at ?? 0)) latest.set(wait.session, wait);
  }
  return [...latest.values()].filter((w) => {
    const at = Date.parse(w.at);
    if (now - at < STALL || now - at > FORGET) return false;
    const active = lastActive(w.transcript);
    return active === null || active <= at + GRACE;
  });
}

function stalled(file, json, now) {
  const found = stalledWaits(readText(file) ?? "", now);
  if (json) console.log(JSON.stringify(found));
  else {
    for (const w of found) {
      const where = w.link ?? `no link, folder ${w.cwd ?? "unknown"}`;
      console.log(`stalled · ${w.session} · ${where} · waiting on a permission prompt since ${utc(Date.parse(w.at))} · mode ${w.mode}`);
    }
  }
  return found.length ? 1 : 0;
}

// The target an npm .cmd shim runs with the shim's own words: `"%dp0%\<path>" %*` (`%~dp0` in older shims).
const SHIM_TARGET = /"%~?dp0%?\\([^"%]+)"\s+%\*/i;

/**
 * How launch starts claude: { file, args, env }, or exit 2 before anything is written. A bare name is found as
 * commandFor finds every tool, never a copy the project ships. On Windows an npm install puts claude on PATH as a .cmd
 * shim, and Node starts a .cmd only through cmd.exe, which would read a prompt's quotes, &, | and % as commands. So the
 * shim's own target starts instead: its script under this node, its .exe as it is. Every word reaches claude unchanged.
 */
export function claudeStart(program, args, { platform = process.platform, env = process.env, cwd = process.cwd(), execPath = process.execPath } = {}) {
  let file = program;
  if (!isAbsolute(program)) {
    // A full path starts that very file. On Windows a bare claude.cmd or claude.exe is looked up with that suffix
    // alone, so a sibling with the other suffix never starts in its place. Elsewhere (WSL) the name is the file name.
    const ext = platform === "win32" ? /\.(cmd|exe)$/i.exec(program)?.[0] : undefined;
    const lookup = ext ? { ...env, PATHEXT: ext } : env;
    const how = commandFor(ext ? program.slice(0, -ext.length) : program, [], { platform, env: lookup, cwd });
    if (how.why) throw refuse(`claude can't start: ${how.why}`);
    // commandFor wraps a .cmd for cmd.exe as one verbatim line, `""<path>" "` when there are no words: take the path back.
    file = how.verbatim ? /^""(.+)" "$/.exec(how.args.at(-1))?.[1] : how.file;
  }
  if (!file || !statSync(file, { throwIfNoEntry: false })?.isFile()) throw refuse(`claude can't start: no file at ${file ?? program}`);
  if (platform !== "win32") return { file, args, env };
  const winEnv = { ...env, NoDefaultCurrentDirectoryInExePath: "1" };
  if (!/\.(cmd|bat)$/i.test(file)) return { file, args, env: winEnv };
  const target = SHIM_TARGET.exec(readFileSync(file, "utf8"))?.[1];
  const path = target && join(dirname(file), ...target.split("\\"));
  if (!path || !/\.(c?js|mjs|exe)$/i.test(path) || !statSync(path, { throwIfNoEntry: false })?.isFile()) {
    throw refuse(`claude can't start: ${file} isn't an npm shim whose script or .exe this launcher can find, and cmd.exe would read the prompt as commands`);
  }
  return /\.exe$/i.test(path) ? { file: path, args, env: winEnv } : { file: execPath, args: [path, ...args], env: winEnv };
}

/** Dispatches an existing attempt, or registers and dispatches the first attempt for a new row. */
function dispatchLaunch(pairs, mode, project, dir) {
  const ledger = fileURLToPath(new URL("./ledger.mjs", import.meta.url));
  const runLedger = (...args) => spawnSync(process.execPath, [ledger, ...args, ...(project ? ["--project", project] : [])], {
    cwd: dir, encoding: "utf8",
  });
  let id, generation;
  if (pairs[0] === "--attempt") {
    if (pairs.length !== 3) throw refuse("--attempt needs a row ID and generation");
    [, id, generation] = pairs;
  } else {
    const added = runLedger("add", ...pairs);
    if (added.status !== 0) throw refuse(`the ledger row was not written, so nothing started: ${(added.stderr || "").trim()}`);
    id = added.stdout.trim();
    generation = "1";
  }
  const dispatched = runLedger("dispatch", id, generation, "--mode", mode);
  if (dispatched.status !== 0) throw refuse(`the ledger attempt was not dispatched, so nothing started: ${(dispatched.stderr || "").trim()}`);
  return dispatched.stdout;
}

/** Starts claude in the selected mode after dispatch. Returns claude's exit code. */
function launch(argv, project, dir) {
  const end = argv.indexOf("--");
  const command = end < 0 ? [] : argv.slice(end + 1);
  if (!command.length || !/^claude(\.cmd|\.exe)?$/i.test(basename(command[0]))) throw refuse("launch needs -- claude <args>");
  const head = argv.slice(1, end);
  const linkAt = head.indexOf("--link");
  const link = linkAt < 0 ? "" : head[linkAt + 1] ?? "";
  const pairs = head.filter((a, i) => !["--link", "--project"].includes(a) && !["--link", "--project"].includes(head[i - 1]));
  if (pairs.some((p) => p.startsWith("mode="))) throw refuse("launch sets mode= itself");
  const mode = sessionMode({ stack: readText(join(dir, "docs", "stack.md")), profile: readText(join(dir, "docs", "profile.toml")) });
  const env = { ...process.env, ONRAILS_SESSION_MODE: mode, ONRAILS_SESSION_LINK: link };
  if (project) env.ONRAILS_SESSION_PROJECT = project;
  const start = claudeStart(command[0], [...launchArgs(mode), ...command.slice(1)], { env, cwd: dir });
  process.stdout.write(dispatchLaunch(pairs, mode, project, dir));
  const run = spawnSync(start.file, start.args, { cwd: dir, stdio: "inherit", env: start.env });
  if (run.error) throw refuse(`claude did not start: ${run.error.message}`);
  return run.status ?? 1;
}

function main(argv) {
  const command = argv[0];
  const own = argv.includes("--") ? argv.slice(0, argv.indexOf("--")) : argv; // what follows -- is claude's
  const at = own.indexOf("--project");
  const project = at < 0 ? undefined : argv[at + 1];
  const now = process.env.ONRAILS_NOW ? Date.parse(process.env.ONRAILS_NOW) : Date.now();
  const dir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  if (command === "mode" || command === "args") {
    const mode = sessionMode({ stack: readText(join(dir, "docs", "stack.md")), profile: readText(join(dir, "docs", "profile.toml")) });
    console.log(command === "mode" ? mode : launchArgs(mode).join(" "));
    return 0;
  }
  if (command === "launch") return launch(argv, project, dir);
  if (command === "stalled") return stalled(waitsFile(project), argv.includes("--json"), now);
  if (command === "hook") {
    const file = waitsFile(project);
    mkdirSync(dirname(file), { recursive: true });
    try {
      hook(readFileSync(0, "utf8"), process.env, file, now);
    } catch (e) {
      // A hook that fails must not hold up the session: say why, and let it go on.
      console.error(`session-mode hook: ${e.message}`);
    }
    return 0;
  }
  console.log("Usage: session-mode.mjs mode | args | hook | stalled [--json] | launch [--link <url>] {--attempt <id> <generation> | <pairs>...} -- claude <args>...  [--project <name>]");
  return 2;
}

/** True when node started this file, also through a symlink: import.meta.url is the real path (#506). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file (a REPL, a loader's stand-in) isn't this module.
  }
}

if (isMainModule()) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(`session-mode: ${e.message}`);
    process.exitCode = e.exit ?? 2;
  }
}
