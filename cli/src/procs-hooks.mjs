// The process registry's background parts (procs.mjs): the watcher that ends paused and timed records,
// the session hooks, and the sweep of what a finished worktree leaves running (stop worktrees, #842). No dependencies.
// The master copy is scripts/procs-hooks.mjs in the kit; sync-skills.mjs copies it next to procs.mjs.
import { realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MINUTE, SCRIPT, age, base, findAgent, inspect, isAgent, isId, livePids, newId, newRecord, past, sameStart, survey } from "./procs-records.mjs";
import { GRACE_S, NO_AGENT, NO_LIST, forget, guarded, isLongProcess, stopRecords } from "./procs-stop.mjs";
import { askAgain, fixable, load, logFor, untrusted, update } from "./procs-store.mjs";

const PROCS = fileURLToPath(new URL("./procs.mjs", import.meta.url));
const WATCH_HOURS = 24;
const ID_CHARS = 40;
const COMMAND_CHARS = 80;
const NAMED = 5;
// What a terminal may act on, reorder or hide: controls (C0, DEL, C1), format characters (every bidi control, the
// zero-width ones, U+FEFF, tag characters, the soft hyphen), lone surrogates, and line and paragraph separators.
// \p{Cs} is a backstop: JSON.stringify already escapes lone surrogates. Default_Ignorable_Code_Point adds what draws
// nothing though it isn't a format character: the Hangul fillers, variation selectors, the combining grapheme joiner
// (#231). Blanks that look like the plain space, or like nothing: every \p{Zs} but U+0020, and the Braille blank
// U+2800. One TOKEN is a JSON escape or one code point, so a cut never splits either.
const UNSAFE = /^(?! )[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Zs}⠀\p{Default_Ignorable_Code_Point}]$/u;
// Combining marks stack on one letter: past MARKS in a row, each is escaped, so a long run can't hide or smear text.
// One right after an escape, or after the opening quote, is escaped too: it would draw on that letter.
const MARK = /^\p{M}$/u;
const MARKS = 3;
const TOKEN = /\\u[0-9a-f]{4}|\\.|./gsu;
// \uXXXX for each UTF-16 unit, so a character past U+FFFF (a tag character) escapes as its whole pair.
const escape = (t) => t.replace(/[\s\S]/g, (u) => `\\u${u.charCodeAt(0).toString(16).padStart(4, "0")}`);

// A record's id or command made safe to print on one line (#233, #231): JSON-quoted, each UNSAFE character, each
// mark past MARKS in a row and each mark right after an escape or the opening quote escaped as \uXXXX, and cut to
// max characters, the last one an ellipsis. With bare, text that needs no escape and no cut prints as it is.
// list, ps and doctor print through it too, with no max, so a plain record prints as before (#250).
export function printable(id, { bare = false, max = ID_CHARS, none = "no id" } = {}) {
  let marks = 0, last = "";
  const tokens = (JSON.stringify(id) ?? none).match(TOKEN).map((t, i) => {
    const mark = MARK.test(t);
    marks = mark ? marks + 1 : 0;
    const out = UNSAFE.test(t) || marks > MARKS || (mark && last.startsWith("\\")) ? escape(t) : t;
    last = i === 0 && t === '"' ? "\\" : out; // the opening quote counts as an escape
    return out;
  });
  const text = tokens.join("");
  if (bare && text === `"${id}"` && text.length <= max) return id;
  if (text.length <= max) return text;
  let out = "";
  for (const t of tokens) { if (out.length + t.length > max - 1) break; out += t; }
  return `${out}\u2026`;
}

// The first NAMED ids, then how many more, so thousands of odd records can't make one huge line.
const named = (ids) => ids.slice(0, NAMED).join(", ") + (ids.length > NAMED ? ` and ${ids.length - NAMED} more` : "");

// The reaper and the watcher outlive the command that starts them, so their parent is gone, and with no CLAUDE_PID
// (as under Codex) walking up never reaches the agent. So that command passes the agent and its parent, each with its
// start time, as --guard <pid>@<start>,... (#174). When the parent's start can't be read, it passes no --guard at
// all: the agent alone would make the runner count the agent as known while the parent goes unguarded.
function guardFlag(sys, me) {
  if (!me.agent) return [];
  const parent = sys.info([me.agent.pid])?.get(me.agent.pid)?.parent;
  const start = Number.isInteger(parent) ? sys.info([parent])?.get(parent)?.start : null;
  if (!start) return [];
  return ["--guard", [me.agent, { pid: parent, start }].map((g) => `${g.pid}@${encodeURIComponent(g.start)}`).join(",")];
}

/** --guard's processes as [{ pid, start }], or null when it wasn't given or can't be read: then the agent isn't known from it. */
export function readGuard(text) {
  if (typeof text !== "string" || !text) return null;
  const held = text.split(",").map((part) => /^(\d+)@(.+)$/.exec(part));
  if (held.some((m) => !m)) return null;
  try { return held.map((m) => ({ pid: Number(m[1]), start: decodeURIComponent(m[2]) })); } catch { return null; } // a broken escape: not known
}

// What the reaper and the watcher guard besides guarded(): the processes --guard passed, and each record's own agent
// and that agent's parent, each only while it runs with its start time. A record is blind when neither CLAUDE_PID,
// the walk up, --guard nor its own live agent tells where the agent is: it gets no signal and stays recorded.
function detachedGuard(sys, all, passed) {
  const owners = all.map((r) => r.agent).filter((a) => Number.isInteger(a?.pid));
  const live = sys.info([...(passed ?? []), ...owners].map((a) => a.pid)) ?? new Map();
  const up = (a) => sameStart(a?.start, live.get(a?.pid));
  const also = [...(passed ?? []).filter(up).map((a) => a.pid), ...owners.filter(up).flatMap((a) => [a.pid, live.get(a.pid).parent])];
  const known = passed !== null || findAgent(sys) !== null;
  return { also, blind: (r) => !known && !up(r.agent) };
}

// Stops recs from a detached runner. Returns the ids it refused as blind, which stay recorded for a later session.
async function stopDetached(sys, recs, all, passed, grace) {
  if (!recs.length) return new Set();
  const { refused } = await stopRecords(sys, recs, { grace, ...detachedGuard(sys, all, passed) });
  return new Set(refused.filter((x) => x.why === NO_AGENT).map((x) => x.r.id));
}

// The watcher stops paused and timed records when their time is up, even if the session sits open for days.
// It is a record too, so stop and session end stop it, and it ends itself when no timed record is left.
export function ensureWatcher(sys, path, me) {
  const watchers = load(path, sys).filter((r) => r.kind === "watcher");
  const live = sys.info(livePids(watchers)) ?? new Map();
  if (watchers.some((r) => sameStart(r.start, live.get(r.pid)))) return;
  const id = newId(sys, path);
  const pid = sys.spawn([process.execPath, PROCS, "watch", "--registry", path, ...guardFlag(sys, me)], { cwd: dirname(path), log: logFor(sys, path, "watch") });
  if (!pid) return;
  const start = sys.info([pid])?.get(pid)?.start;
  if (!start) return void sys.killSpawned(pid); // a record without a start time is never kept
  const flags = { why: "stops paused and timed processes when their time is up", until: "no timed process is left", for: WATCH_HOURS * 60 };
  const fields = { id, kind: "watcher", pid, group: sys.platform !== "win32", start, command: "procs.mjs watch" };
  update(sys, path, (procs) => [...procs, newRecord(sys, me, flags, fields)]);
}

/**
 * One pass of the watcher: stops what's past its time or pause. Returns how many timed records are left, or null
 * when the registry can't be trusted now (git may track it since a checkout): then nothing is read or written.
 */
export async function expire(sys, path, passed = null) {
  askAgain(sys);
  if (untrusted(sys, path)) return null;
  const all = load(path, sys);
  const recs = all.filter((r) => r.kind !== "watcher");
  const live = sys.info(livePids(recs));
  if (!live) return 0;
  const seen = inspect(recs, live, {}, sys.now());
  const due = seen.filter((r) => r.alive && (past(r.deadline, sys.now()) || (r.state === "paused" && past(r.pausedUntil, sys.now()))));
  const kept = await stopDetached(sys, due, all, passed);
  const gone = new Set([...due, ...seen.filter((r) => !r.alive)].map((r) => r.id).filter((id) => !kept.has(id)));
  update(sys, path, (procs) => procs.filter((r) => !gone.has(r.id)));
  return seen.filter((r) => r.alive && !due.includes(r) && (r.deadline || r.pausedUntil)).length;
}

export async function watch(sys, path, passed = null) {
  const end = sys.now() + WATCH_HOURS * 60 * MINUTE;
  let left = 0;
  while (sys.now() < end && (left = await expire(sys, path, passed)) > 0) await sys.sleep(MINUTE);
  if (left === null) return 1; // the registry can't be trusted now: it is left exactly as it is
  askAgain(sys);
  update(sys, path, (procs) => procs.filter((r) => r.pid !== sys.selfPid));
  return 0;
}

export function sessionStart(sys, log, { dir, me }) {
  const stale = (survey(sys, dir, me, { prune: true }) ?? []).filter((r) => r.stale);
  const skipped = fixable(sys, dir);
  if (skipped.length) {
    log("### A process registry was skipped (the process registry)");
    for (const why of skipped) log(`- ${why}`);
    log("Until then its processes aren't listed, stopped or cleaned up at session end. Tell the person in your first reply, with what it says to do.");
  }
  if (stale.length) {
    log("### Background processes left running (the process registry)");
    const command = (r) => printable(r.command, { bare: true, max: COMMAND_CHARS, none: "no command" });
    for (const r of stale) log(`- ${printable(r.id, { bare: true })} · ${command(r)} · ${age(sys.now() - Date.parse(r.startedAt))} · ${r.stale}`);
    log(`onRails started them. Stop them now with \`${SCRIPT} stop stale\`, and say so in your first reply.`);
  }
  // After the stale list, which the hook always printed: an error in this extra scan (a process table that can't be read) must never hide it.
  try { worktreeLeftovers(sys, log, { dir, me }); } catch { /* the scan only adds a hint, and the hook fails open */ }
  return 0;
}

// Codex caps SessionEnd hooks at 3 seconds, too short for the grace. So a detached reaper does TERM, the wait
// and KILL, and ends on its own. /clear ends a session too: the next one has a new id and couldn't stop these.
// The watcher is a record of this session, so it stops here too. The tool's own timers (the sweep timer,
// scheduled tasks) can only be cancelled by the agent's tools, so the hook leaves them (docs/decisions.md).
export async function sessionEnd(sys, log, { dir, me }) {
  let hook = {};
  try { hook = JSON.parse((await sys.stdin()) || "{}"); } catch { hook = {}; } // run by hand: no hook input
  const owner = { ...me, session: hook.session_id || me.session };
  // Only ids the registry itself makes go to the reaper, after --, so a record's id can never be read as an option.
  // The others are named and counted, never skipped in silence (#233).
  const ours = (survey(sys, dir, owner, { prune: true }) ?? []).filter((r) => r.mine || r.owner === "gone");
  const due = ours.filter((r) => isId(r.id));
  const odd = ours.filter((r) => !isId(r.id)).map((r) => printable(r.id));
  const guard = due.length ? guardFlag(sys, me) : [];
  for (const path of new Set(due.map((r) => r.path))) {
    const here = due.filter((r) => r.path === path);
    const reaper = sys.spawn([process.execPath, PROCS, "reap", "--registry", path, ...guard, "--", ...here.map((r) => r.id)], { cwd: dirname(path), log: logFor(sys, path, "reap") });
    if (!reaper) { await stopRecords(sys, here, { grace: 2 }); forget(sys, here); }
  }
  if (due.length) log(`Stopping ${due.length} background process(es) this session or an ended one started.`);
  if (odd.length) log(`Not stopping ${odd.length} background process(es) whose record id the registry didn't make (${named(odd)}), `
    + "so the id never reaches the reaper's options. They stay recorded, and the next session lists them as stale.");
  return 0;
}

export async function reap(sys, path, ids, grace, passed = null) {
  const all = load(path, sys);
  const kept = await stopDetached(sys, all.filter((r) => ids.includes(r.id)), all, passed, grace);
  update(sys, path, (procs) => procs.filter((r) => !ids.includes(r.id) || kept.has(r.id)));
  return 0;
}

// What a finished worktree leaves running (#842): `stop worktrees` lists and stops the processes inside the kit's worktrees
// (.claude/worktrees/*), registered or not, by each one's working folder from /proc (Linux) or lsof (macOS, #849); where the
// folders can't be read (Windows, or lsof failing) it changes nothing and says so. `stop worktrees` takes this repo's, older
// than 3 hours (--older <hours>), and only a server or watcher the guard's classifier knows (or a record whose owner is
// gone); `--in <folder>` one worktree at any age, also a removed one, whatever runs in it. Never stopped: this script, its parent, the agent and what is above them, any agent, what another live agent
// started, and in the sweep also what this agent started or a record with a live owner holds.
export const OLDER_HOURS = 3;
const KIT = /^(.*?[\\/]\.claude[\\/]worktrees[\\/][^\\/]+)(?:[\\/]|$)/;
const norm = (p) => p.replace(/\\/g, "/");
/** The worktree folder a path is in (a removed one reads "<path> (deleted)" in /proc), or null. */
export const worktreeOf = (path) => KIT.exec(String(path).replace(/ \(deleted\)$/, ""))?.[1] ?? null;

// A folder's real path, also when it is gone: the real path of the nearest folder above it that is there, and the rest.
function real(path) {
  const rest = [];
  for (let p = path; dirname(p) !== p; p = dirname(p)) {
    try { return join(realpathSync(p), ...rest); } catch { rest.unshift(basename(p)); }
  }
  return path;
}

// The worktree --in names: a kit worktree, or a folder git lists as a linked worktree (never the main checkout).
function oneWorktree(sys, dir, flag) {
  const folder = real(resolve(sys.cwd, flag));
  const listed = (sys.git(dir, ["worktree", "list", "--porcelain"]) ?? "").split("\n").filter((l) => l.startsWith("worktree ")).map((l) => real(l.slice(9)));
  if (listed[0] === folder) return { error: `${folder} is the main checkout, not a worktree: nothing was changed.` };
  const wt = worktreeOf(folder) ?? (listed.includes(folder) ? folder : null);
  return wt ? { only: wt } : { error: `--in takes a worktree: a folder inside .claude/worktrees, or one \`git worktree list\` shows. ${folder} is neither, so nothing was changed.` };
}

// This repo's worktrees: the main checkout's .claude/worktrees.
function repoWorktrees(sys, dir) {
  const common = sys.git(dir, ["rev-parse", "--git-common-dir"]);
  if (!common) return { error: "Run it inside a repo, or name one worktree with --in <folder>: nothing was changed." };
  const abs = resolve(dir, common);
  return { under: join(real(basename(abs) === ".git" ? dirname(abs) : abs), ".claude", "worktrees") };
}

// Why a platform's working folders can't be read (#849): Linux has /proc, macOS reads them with lsof, Windows has no way here.
const WHY_NOT = { linux: "Linux has /proc", darwin: "macOS reads them with lsof, and it gave no answer", win32: "Windows has no way to read them here" };

const ancestors = (byPid, pid) => {
  const out = [];
  for (let p = byPid.get(pid)?.ppid, i = 0; p > 1 && byPid.has(p) && i < 64; p = byPid.get(p).ppid, i++) out.push(p);
  return out;
};

/**
 * The processes to stop: { found: [{ pid, cwd, wt, age, mem, start, record }], ... }, or { error, code }. scope is { only } or
 * { under }, minAge in seconds. A process is left alone when it is this script, its parent, the agent or above them, an
 * agent itself, too young, or started by another live agent. In a sweep (not --in) also when this agent started it or a
 * live record holds it or a parent, and unless it is a server or watcher (isLongProcess) or a gone session's record (#844).
 */
export function findInWorktrees(sys, dir, me, { scope, minAge }) {
  const rows = sys.table(), cwds = sys.cwds?.() ?? null;
  if (!rows) return { error: "Can't read the process list here (ps failed), so nothing was changed.", code: 1 };
  if (!cwds) return { error: `Can't read where processes run on ${sys.platform} (${WHY_NOT[sys.platform] ?? "only Linux and macOS can read them"}), so nothing was changed. Stop one by hand with \`stop <pid>\` after the person says yes.`, code: 1 };
  const seen = survey(sys, dir, me);
  if (!seen) return { error: "Can't read the process list here (ps failed), so nothing was changed.", code: 1 };
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  const agents = rows.filter((r) => isAgent(r.args)).map((r) => r.pid);
  const never = new Set([...guarded(sys), ...agents].flatMap((pid) => [pid, ...ancestors(byPid, pid)]));
  const mine = findAgent(sys);
  const owned = new Set(scope.only ? agents.filter((pid) => pid !== mine) : [...agents, ...seen.filter((r) => !r.stale).map((r) => r.pid)]);
  const wtOf = (cwd) => {
    if (scope.only) { const c = norm(cwd.replace(/ \(deleted\)$/, "")), only = norm(scope.only); return c === only || c.startsWith(`${only}/`) ? scope.only : null; }
    const wt = worktreeOf(cwd);
    return wt && norm(wt).startsWith(`${norm(scope.under)}/`) ? wt : null;
  };
  const inside = rows.filter((r) => cwds.has(r.pid) && wtOf(cwds.get(r.pid)) && !never.has(r.pid)
    && !owned.has(r.pid) && !ancestors(byPid, r.pid).some((p) => owned.has(p))
    && (scope.only || seen.some((x) => x.pid === r.pid) || isLongProcess(r.args)));
  const ages = minAge > 0 ? sys.ages?.(inside.map((r) => r.pid)) : new Map();
  if (!ages) return { error: "Can't read how old processes are here, so nothing was changed.", code: 1 };
  const old = inside.filter((r) => minAge <= 0 || ages.get(r.pid) >= minAge);
  // A parent's stop takes its children, so only the top of each tree is listed.
  const tops = old.filter((r) => !ancestors(byPid, r.pid).some((p) => old.some((o) => o.pid === p)));
  const live = sys.info(tops.map((r) => r.pid));
  if (!live) return { error: NO_LIST, code: 1 };
  const found = tops.filter((r) => live.has(r.pid)).map((r) => ({ pid: r.pid, args: r.args, cwd: cwds.get(r.pid), wt: wtOf(cwds.get(r.pid)),
    ms: (ages.get(r.pid) ?? 0) * 1000, mem: live.get(r.pid).mem, start: live.get(r.pid).start, record: seen.find((s) => s.pid === r.pid) }));
  return { found };
}

const yes = async (ask, question) => Boolean(ask) && /^y(es)?$/i.test(await ask(`${question} [y/N] `));
const fail = (log, message, code = 1) => (log(message), code);
// A process's command line as a list shows it: the program and its first word, each cut to its file name or before any `=`, then an
// ellipsis. Arguments can carry a token (rule 9). Moved from procs-records.mjs, which is near its 500 lines (#2296).
function outline(args) {
  const word = (w) => (w.includes("=") ? `${w.slice(0, w.indexOf("="))}=\u2026` : base(w));
  const [program, first, ...more] = String(args ?? "").trim().split(/\s+/);
  return `${word(program)}${first ? ` ${word(first)}` : ""}${more.length ? " \u2026" : ""}`;
}
const line = (p) => `- pid ${p.pid} · ${age(p.ms)} · ${p.mem ? `${Math.round(p.mem / 1024)} MB · ` : ""}${basename(p.wt)}${p.cwd.endsWith(" (deleted)") ? " (removed)" : ""} · ${printable(outline(p.args), { bare: true, max: 100, none: "no command" })}`;

// The session-start hook (#843) names the servers and watchers the sweep would take (older than OLDER_HOURS) and the command that
// clears them. It only lists: where processes' folders can't be read (Windows, or lsof failing on macOS), it says nothing.
function worktreeLeftovers(sys, log, { dir, me }) {
  const scope = repoWorktrees(sys, dir);
  const { found = [] } = scope.error ? {} : findInWorktrees(sys, dir, me, { scope, minAge: OLDER_HOURS * 3600 });
  if (!found.length) return;
  log("### Processes left in worktrees (the process registry)");
  for (const p of found) log(line(p));
  log(`Each runs in one of this repo's worktrees and is older than ${OLDER_HOURS} hours. Clear them with \`${SCRIPT} stop worktrees\` (add --yes on Full), and say so in your first reply.`);
}

/** `stop worktrees`: lists what runs in the worktrees, asks (or takes --yes), stops it, and says what is left. */
export async function stopWorktrees(sys, log, { dir, me, flags, ask, stopCmd }) {
  const hours = flags.older === undefined ? null : Number(flags.older);
  if (hours !== null && !(hours >= 0)) return fail(log, "--older takes hours, 0 or more", 2);
  const scope = flags.in !== undefined ? oneWorktree(sys, dir, flags.in) : repoWorktrees(sys, dir);
  if (scope.error) return fail(log, scope.error, 2);
  const minAge = (hours ?? (scope.only ? 0 : OLDER_HOURS)) * 3600;
  const result = findInWorktrees(sys, dir, me, { scope, minAge });
  if (result.error) return fail(log, result.error, result.code);
  const { found } = result;
  const where = scope.only ? scope.only : `this repo's worktrees, older than ${minAge / 3600} h`;
  if (!found.length) return log(`Nothing is running in ${where}.`), 0;
  log(`Running in ${where} (${found.length}):`);
  for (const p of found) log(line(p));
  const again = `${stopCmd} worktrees${flags.in !== undefined ? ` --in ${flags.in}` : ""}${hours !== null ? ` --older ${flags.older}` : ""} --yes`;
  if (!flags.yes && !(await yes(ask, `Stop ${found.length === 1 ? "it" : `these ${found.length}`}?`))) {
    return fail(log, `Left everything alone. Ask the person first (on Full, go ahead). After a yes: ${again}`);
  }
  const recs = found.map((p) => p.record ?? { id: `pid ${p.pid}`, pid: p.pid, start: p.start, group: false });
  const grace = flags.grace ? Number(flags.grace) : GRACE_S;
  const { stopped, killed, refused } = await stopRecords(sys, recs, { grace });
  forget(sys, [...stopped, ...killed].filter((r) => r.path));
  for (const r of stopped) log(`Stopped ${r.id}`);
  for (const r of killed) log(`Killed ${r.id} after ${grace} s`);
  for (const { r, why } of refused) log(`Left ${r.id} alone: ${why}.`);
  sys.fresh?.();
  const left = findInWorktrees(sys, dir, me, { scope, minAge }).found ?? [];
  log(left.length ? `Still running there: ${left.length}.` : "Nothing is left running there.");
  return refused.length || left.length ? 1 : 0;
}
