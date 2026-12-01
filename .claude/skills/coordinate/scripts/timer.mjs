#!/usr/bin/env node
// The coordinator's one sweep timer. Its state is in the checkout's ignored .onrails/timer.md,
// so every session in that checkout sees the same timer:
//   Sweep timer: live · <kind> · <id> · every <n> min · next <ISO time, UTC>
//   Sweep timer: none
// A missing line goes right after a "## Loop" heading, or else the first heading.
// No dependencies. Exit 0 means yes or done, 1 means no, 2 means a usage error.
//   node timer.mjs status                         live|dead <id> <kind> <interval> <next>, or none
//   node timer.mjs should-arm                     0: no timer, or dead (past due by more than 3x its interval)
//   node timer.mjs loop-status [--sessions <file>]  report from the timer and a session list for this repo
//   node timer.mjs dead-id                        0 and the tool id to cancel, when the recorded timer is dead
//   node timer.mjs armed <kind> <id> <interval>   writes the line; next = now + interval minutes
//   node timer.mjs fired <tag> [kind]             0: the line names this timer (next moves on); 1: stale or duplicate,
//                                                 and for a repeating kind it prints stale-cancel <tag>
//   node timer.mjs interval <10|30>               rewrites the interval only; prints changed or same
//   node timer.mjs refresh                        0: a busy coordinator mid-turn moves next on (#222); 1: no timer
//   node timer.mjs cancelled                      writes none
// The supervisor (#206) restarts a loop whose session died. Its line sits under the sweep timer's:
//   Supervisor: live · <kind> · <id> · every 60 min
//   Supervisor: none
//   node timer.mjs supervisor-armed <kind> <id>   writes the live line; 1 and the live id when one is already live
//   node timer.mjs supervisor-cancelled           writes none, once
//   node timer.mjs supervise                      0 restart: supervisor live, sweep timer none or dead;
//                                                 1 alive: sweep timer live; 1 stopped: no live supervisor
// Only those two forms are the script's own. Any other line that starts with "Supervisor:" is the person's: left alone.
// Kinds: send_later and wake-up are one-shots; loop and scheduled-task repeat; foreground is the
// foreground loop. An id is <tag>+<tool id>. The tag is yours and goes in the firing message
// ("Sweep timer fired <tag> <kind>"), because the message is set before the tool returns its own id,
// which you need to cancel the timer.
// --file <path> overrides the state path. --now <ISO time> (for tests) works with every command.
import { spawnSync } from "node:child_process";
import { appendFileSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MINUTE = 6e4;
// [ \t], not \s: the match must not eat the blank line above it.
const LINE = /^[ \t]*[-*]?[ \t]*(\*\*)?Sweep timer:(\*\*)?[^\n]*$/m;
const REPEATING = new Set(["loop", "scheduled-task"]);
const LIVE = /Sweep timer:(?:\*\*)?\s*live · (\S+) · (\S+) · every (\d+) min · next (\S+)/;
// "live", alone or with fields, or "none": a garbled own line is still replaced; "Supervisor: ask about the logo" isn't.
const SUP_LINE = /^[ \t]*[-*]?[ \t]*(?:\*\*)?Supervisor:(?:\*\*)?[ \t]*(?:live(?:[ \t]*·[^\n]*)?|none[ \t]*)\r?$/m;
const SUP_LINES = new RegExp(`${SUP_LINE.source}\\n?`, "gm");
const SUP_LIVE = /Supervisor:(?:\*\*)?\s*live · \S+ · (\S+) · every \d+ min/;
const LOCAL_STATE = ".onrails/timer.md";

/** The timer in a state file's text: { kind, id, interval, next } or null. */
export function parse(text) {
  const m = LIVE.exec(text.match(LINE)?.[0] ?? "");
  return m ? { kind: m[1], id: m[2], interval: Number(m[3]), next: m[4] } : null;
}

/** The line for a timer, or for none. */
export const format = (t) => (t ? `Sweep timer: live · ${t.kind} · ${t.id} · every ${t.interval} min · next ${t.next}` : "Sweep timer: none");

/** The text with its Sweep timer line replaced, or added after the "## Loop" or first heading, never at the end. */
export function withLine(text, timer) {
  const line = format(timer);
  if (!LINE.test(text) && SUP_LINE.test(text)) return text.replace(SUP_LINE, (sup) => `${line}\n${sup}`);
  return place(text, LINE, line);
}

/** The ids on the state file's live Supervisor lines. More than one means duplicates: any live one counts. */
const supervisors = (text) => [...text.matchAll(SUP_LINES)].map((m) => SUP_LIVE.exec(m[0])?.[1]).filter(Boolean);

/** The text with its Supervisor line replaced, or added right under the Sweep timer line, or where that line would go. */
function withSupervisor(text, sup) {
  const line = sup ? `Supervisor: live · ${sup.kind} · ${sup.id} · every 60 min` : "Supervisor: none";
  if (!SUP_LINE.test(text) && LINE.test(text)) return text.replace(LINE, (sweep) => `${sweep}\n${line}`);
  let seen = false;
  // Keeps the first own line and drops later duplicates, so two live lines can't appear.
  const once = text.replace(SUP_LINES, (m) => (seen ? "" : ((seen = true), m)));
  return place(once, SUP_LINE, line);
}

/** The text with the line that matches pattern replaced, or added after the "## Loop" or first heading. */
function place(text, pattern, line) {
  if (pattern.test(text)) return text.replace(pattern, line);
  const heading = /^## Loop\b[^\n]*$/m.exec(text) ?? /^#[^\n]*$/m.exec(text);
  if (!heading) return `${line}\n\n${text}`;
  const end = heading.index + heading[0].length;
  const rest = text.slice(end).replace(/^\n+/, "");
  return `${text.slice(0, end)}\n\n${line}\n${rest ? `\n${rest}` : ""}`;
}

/** True when there's no live timer, or it is past due by more than 3 times its interval. */
export function shouldArm(timer, now) {
  if (!timer) return true;
  const next = Date.parse(timer.next);
  return !Number.isFinite(next) || now - next > 3 * timer.interval * MINUTE;
}

const at = (now, minutes) => new Date(now + minutes * MINUTE).toISOString().replace(/\.\d{3}Z$/, "Z");
const SAFE = /^[A-Za-z0-9_./:+-]+$/;
const tagOf = (id) => id.split("+")[0];
const toolId = (id) => (id.includes("+") ? id.slice(id.indexOf("+") + 1) : id);
const MAX_SESSION_BYTES = 1024 * 1024;

function readSessionList(path) {
  if (!statSync(path).isFile()) return null;
  // Nonblocking protects the open if a regular file was swapped for a FIFO after stat.
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_SESSION_BYTES) return null;
    const bytes = Buffer.allocUnsafe(MAX_SESSION_BYTES + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(fd, bytes, length, bytes.length - length, null);
      if (!count) return JSON.parse(bytes.toString("utf8", 0, length));
      length += count;
    }
    return null;
  } finally {
    closeSync(fd);
  }
}

// The caller's session tool supplies [{role, status}] for this repo. Unknown and an empty list mean different things.
function coordinatorRunning(path) {
  if (!path) return null;
  try {
    const sessions = readSessionList(path);
    if (!Array.isArray(sessions)) return null;
    if (sessions.some((s) => s?.role === "coordinator" && s.status === "running")) return true;
    return sessions.every((s) => typeof s?.role === "string" && typeof s.status === "string") ? false : null;
  } catch {
    return null;
  }
}

/** Runs one command on the state text. Returns { code, out, text } where text is the new file, if it changed. */
export function run(args, text, now) {
  const timer = parse(text);
  const [cmd, ...rest] = args;
  const usage = (out) => ({ code: 2, out });
  switch (cmd) {
    case "status":
      if (!timer) return { code: 0, out: "none" };
      return { code: 0, out: `${shouldArm(timer, now) ? "dead" : "live"} ${timer.id} ${timer.kind} ${timer.interval} ${timer.next}` };
    case "dead-id":
      if (!timer || !shouldArm(timer, now)) return { code: 1, out: timer ? `live ${timer.id}: nothing to cancel` : "none: nothing to cancel" };
      if (timer.kind === "foreground") return { code: 1, out: "dead foreground loop: nothing to cancel" };
      return { code: 0, out: toolId(timer.id) };
    case "should-arm":
      return shouldArm(timer, now) ? { code: 0, out: timer ? "arm: the recorded timer is dead" : "arm: no timer" } : { code: 1, out: `live ${timer.id}: arm nothing` };
    case "loop-status": {
      if (rest.length && (rest.length !== 2 || rest[0] !== "--sessions" || !rest[1])) return usage("loop-status [--sessions <file>]");
      const running = coordinatorRunning(rest[1]);
      if (running) return { code: 0, out: "Loop running (coordinator session)." };
      if (!shouldArm(timer, now)) return { code: 0, out: "Loop running (live sweep timer)." };
      return { code: 0, out: running === null ? "Loop status unknown (session list unavailable, no live sweep timer)." : "No running loop found." };
    }
    case "armed": {
      const [kind, id, minutes] = rest;
      const interval = Number(minutes);
      if (!kind || !id || !SAFE.test(kind) || !SAFE.test(id) || !Number.isInteger(interval) || interval <= 0) return usage("armed <kind> <id> <interval-min>");
      const next = { kind, id, interval, next: at(now, interval) };
      return { code: 0, out: format(next), text: withLine(text, next) };
    }
    case "fired": {
      const [id, kind] = rest;
      if (!id) return usage("fired <tag> [kind]");
      if (!timer || (timer.id !== id && tagOf(timer.id) !== id)) {
        if (REPEATING.has(kind)) return { code: 1, out: `stale-cancel ${id}` };
        return { code: 1, out: `stale: ${id} isn't the live timer. Do the sweep, arm nothing.` };
      }
      const next = { ...timer, next: at(now, timer.interval) };
      return { code: 0, out: format(next), text: withLine(text, next) };
    }
    case "interval": {
      const interval = Number(rest[0]);
      if (interval !== 10 && interval !== 30) return usage("interval <10|30>");
      if (!timer) return { code: 1, out: "none: no timer to change" };
      if (timer.interval === interval) return { code: 0, out: "same" };
      return { code: 0, out: "changed", text: withLine(text, { ...timer, interval }) };
    }
    case "refresh": {
      if (!timer) return { code: 1, out: "none: no timer to refresh" };
      const next = { ...timer, next: at(now, timer.interval) };
      return { code: 0, out: format(next), text: withLine(text, next) };
    }
    case "cancelled":
      return { code: 0, out: "Sweep timer: none", text: withLine(text, null) };
    case "supervisor-armed": {
      const [kind, id] = rest;
      if (!kind || !id || !SAFE.test(kind) || !SAFE.test(id)) return usage("supervisor-armed <kind> <id>");
      const live = supervisors(text);
      if (live.length) return { code: 1, out: `live ${live.join(" ")}: a supervisor is already live. Arm nothing, or cancel it first (supervisor-cancelled).` };
      const next = withSupervisor(text, { kind, id });
      return { code: 0, out: next.match(SUP_LINE)[0], text: next };
    }
    case "supervisor-cancelled":
      return { code: 0, out: "Supervisor: none", text: withSupervisor(text, null) };
    case "supervise":
      if (!supervisors(text).length) return { code: 1, out: "stopped" };
      return shouldArm(timer, now) ? { code: 0, out: "restart" } : { code: 1, out: "alive" };
    default:
      return usage("status | should-arm | loop-status [--sessions <file>] | dead-id | armed <kind> <id> <interval-min> | fired <tag> [kind] | interval <10|30> | refresh | cancelled | supervisor-armed <kind> <id> | supervisor-cancelled | supervise");
  }
}

function legacyLines() {
  const path = "docs/state.md";
  if (!existsSync(path)) return "";
  const text = readFileSync(path, "utf8");
  const supervisorLines = Array.from(text.matchAll(SUP_LINES), ([line]) => line.trimEnd());
  const lines = [text.match(LINE)?.[0], ...supervisorLines].filter(Boolean);
  return lines.length ? `${lines.join("\n")}\n` : "";
}

function ensureIgnored() {
  const git = (...args) => spawnSync("git", args, { encoding: "utf8", timeout: 5000 });
  const ignored = () => git("check-ignore", "--quiet", "--", LOCAL_STATE).status === 0;
  if (ignored()) return;
  // Some installs ignore only trust.local.json. Use Git's local exclude file in those checkouts.
  const tracked = git("ls-files", "--error-unmatch", "--", LOCAL_STATE);
  if (tracked.status !== 1) throw new Error(`Can't keep ${LOCAL_STATE} out of Git.`);
  const common = git("rev-parse", "--git-common-dir");
  if (common.status !== 0) return;
  const info = resolve(realpathSync(common.stdout.trim()), "info");
  if (!lstatSync(info, { throwIfNoEntry: false })?.isDirectory()) return;
  const path = resolve(info, "exclude");
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (!entry?.isFile() || entry.nlink !== 1) return;

  // Linked worktrees share this file. Verify the opened inode before appending to it.
  const fd = openSync(path, constants.O_WRONLY | constants.O_APPEND | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== entry.dev || opened.ino !== entry.ino) return;
    appendFileSync(fd, `\n/${LOCAL_STATE}\n`);
  } finally {
    closeSync(fd);
  }
  if (!ignored()) throw new Error(`Can't keep ${LOCAL_STATE} out of Git. Check the checkout's ignore rules.`);
}

function saveMigration(path, text) {
  const fd = openSync(path, "wx");
  try {
    try {
      writeFileSync(fd, text);
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    // Leave the legacy lines authoritative if only part of the migration was written.
    unlinkSync(path);
    throw error;
  }
}

function main(argv) {
  const args = [];
  let file = null;
  let now = Date.now();
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--file") file = argv[++i];
    else if (argv[i] === "--now") now = Date.parse(argv[++i]);
    else args.push(argv[i]);
  }
  if (file === undefined || file === "" || !Number.isFinite(now)) return console.error("--file needs a path, --now an ISO time"), 2;
  const path = resolve(file ?? LOCAL_STATE);
  if (file === null) {
    const folder = lstatSync(dirname(path), { throwIfNoEntry: false });
    const entry = lstatSync(path, { throwIfNoEntry: false });
    if ((folder && !folder.isDirectory()) || (entry && !entry.isFile())) throw new Error(`Can't use ${LOCAL_STATE} as a local timer file.`);
  }
  const stored = existsSync(path);
  const migrated = file === null && !stored ? legacyLines() : "";
  let text = stored ? readFileSync(path, "utf8") : migrated || "# State\n";
  let r = run(args, text, now);
  const changed = r.text !== undefined && r.text !== text;
  if (r.code !== 2 && (migrated || changed)) {
    try {
      if (file === null) {
        ensureIgnored();
        mkdirSync(dirname(path), { recursive: true });
      }
      if (migrated) {
        // A status check can migrate the legacy lines while another command is recording a new timer.
        try {
          saveMigration(path, migrated);
        } catch (error) {
          if (error.code !== "EEXIST") throw error;
          text = readFileSync(path, "utf8");
          r = run(args, text, now);
        }
      }
      if (r.text !== undefined && r.text !== text) writeFileSync(path, r.text);
    } catch (error) {
      if (!migrated || args[0] !== "status") throw error;
      // Status can report the legacy timer and retry migration on its next call.
    }
  }
  (r.code === 2 ? console.error : console.log)(r.code === 2 ? `Usage: timer.mjs ${r.out}` : r.out);
  return r.code;
}

/** True when node started this file, also through a symlinked file or folder: import.meta.url is the real path, so
 * argv[1] is resolved to its real path too (#506, as in pr-size.mjs, #439). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file (a REPL, a loader's stand-in) isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
