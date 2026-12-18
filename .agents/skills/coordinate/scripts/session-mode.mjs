#!/usr/bin/env node
// The permission mode for a Claude Code session the kit starts (#2363), and the report of one stalled on a prompt.
//   node session-mode.mjs mode       the mode: auto, the profile's opt-out, or `own` (no flag: the person's own mode)
//   node session-mode.mjs args       the flag words for `claude`: `--permission-mode <mode>`, or nothing for `own`
//   node session-mode.mjs launch --link <url> <ledger pairs>... -- claude <args>...
//       records the launch's ledger row with mode=, then starts claude with the mode's flags and the session's env
//   node session-mode.mjs hook       Notification hook: a kit-started session's permission prompt is recorded
//   node session-mode.mjs stalled [--json]   one line per kit-started session waiting on a prompt for 10 min; exit 1
// Full and Recommended (the Level line in docs/stack.md) start in auto. Hands-on, custom, a missing line or a missing
// file pass no flag, so a level below the one that allows auto never gets it. `permission_mode` under [sessions] in
// docs/profile.toml is the opt-out, and wins on Full and Recommended. bypassPermissions is never a mode here: auto
// keeps Claude Code's classifier running, bypass would switch it off. A bad opt-out is exit 2 and prints no flag.
// A session counts as kit-started only when its launcher set ONRAILS_SESSION_MODE, so a session the person started by
// hand is never recorded. ONRAILS_SESSION_LINK is the issue or pull request it works on, the link the report gives.
// launch writes the row before it starts anything: a row it can't write starts nothing (#1437). It passes the board's
// project name as ONRAILS_SESSION_PROJECT, so the Notification hook records prompts where the sweep reads them.
// On Windows, claude is found the way the kit finds every tool (command-for.mjs): an npm-installed claude.cmd starts
// through cmd.exe with plain words only, so the prompt after -p goes on stdin, which claude -p reads (#2388).
// Every command takes --project <name>. ONRAILS_NOW sets the clock, for tests.
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve, win32 } from "node:path";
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

const PLAIN = /^[\w.:=/@$+,-]+$/;

/**
 * How `claude <args>` starts with the mode's flags and the session env: { file, args, env, verbatim, input }. Off
 * Windows, as given. On Windows, by the kit's tool lookup (a full path is looked up in its own folder): a .cmd shim
 * only through cmd.exe, so a prompt that isn't plain words moves from after -p (or the end) to stdin.
 */
export function startCommand(command, flags, env, { platform = process.platform, cwd = process.cwd() } = {}) {
  const args = [...flags, ...command.slice(1)];
  if (platform !== "win32") return { file: command[0], args, env };
  const p = args.findIndex((a) => a === "-p" || a === "--print");
  // The prompt: the word after -p, or else the last word when no flag comes just before it (that word is a value).
  const last = args.length - 1;
  const at = p < 0 ? -1 : args[p + 1] && !args[p + 1].startsWith("-") ? p + 1
    : last > p + 1 && !args[last].startsWith("-") && !args[last - 1].startsWith("-") ? last : -1;
  const prompt = at >= 0 && !PLAIN.test(args[at]);
  const words = prompt ? args.filter((_, i) => i !== at) : args;
  const full = win32.isAbsolute(command[0]);
  const lookup = full ? { ...env, PATH: win32.dirname(command[0]), Path: undefined } : env;
  const name = basename(command[0]).replace(/\.(cmd|exe)$/i, "");
  const found = commandFor(name, words, { platform, env: lookup, cwd });
  if (found.why) throw refuse(`claude can't start, so nothing was recorded: ${found.why}`);
  return { ...found, env: { ...env, NoDefaultCurrentDirectoryInExePath: "1" }, ...(prompt ? { input: args[at] } : {}) };
}

/** Records the launch's ledger row, then starts claude in the selected mode. Returns claude's exit code. */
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
  // Found before the row is written: a claude that can't start leaves no launch row behind.
  const start = startCommand(command, launchArgs(mode), env, { cwd: dir });
  const ledger = fileURLToPath(new URL("./ledger.mjs", import.meta.url));
  const added = spawnSync(process.execPath, [ledger, "add", ...pairs, `mode=${mode}`, ...(project ? ["--project", project] : [])], {
    cwd: dir, encoding: "utf8",
  });
  if (added.status !== 0) throw refuse(`the ledger row was not written, so nothing started: ${(added.stderr || "").trim()}`);
  process.stdout.write(added.stdout);
  const run = spawnSync(start.file, start.args, {
    cwd: dir, env: start.env, windowsVerbatimArguments: Boolean(start.verbatim),
    ...(start.input === undefined ? { stdio: "inherit" } : { input: start.input, stdio: ["pipe", "inherit", "inherit"] }),
  });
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
  console.log("Usage: session-mode.mjs mode | args | hook | stalled [--json] | launch [--link <url>] <pairs>... -- claude <args>...  [--project <name>]");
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
