// What is left running inside the kit's worktrees (.claude/worktrees/<name>), registered or not (#842). A review or issue
// worktree is thrown away when its work is done, but a server started in it with no registry record, or by a session
// that died, keeps its memory for days. `procs.mjs stop worktrees` finds those by each process's working folder, lists
// them and stops them after a yes. It reads /proc, so it works on Linux; elsewhere it changes nothing and says so. No
// dependencies. The master copy is scripts/procs-worktrees.mjs in the kit; sync-skills.mjs copies it next to procs.mjs.
//   stop worktrees                 this repo's worktrees, for processes older than 3 hours (--older <hours> changes it)
//   stop worktrees --in <folder>   one worktree, every age: the one being finished or removed (it may already be gone)
// Never stopped: this script, its parent, the agent and everything above them, any agent (claude, codex), and in the
// sweep a process a live agent started or a record whose owner is alive and not past its time.
import { realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { printable } from "./procs-hooks.mjs";
import { age, isAgent, survey } from "./procs-records.mjs";
import { GRACE_S, NO_LIST, forget, guarded, stopRecords } from "./procs-stop.mjs";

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

const ancestors = (byPid, pid) => {
  const out = [];
  for (let p = byPid.get(pid)?.ppid, i = 0; p > 1 && byPid.has(p) && i < 64; p = byPid.get(p).ppid, i++) out.push(p);
  return out;
};

/**
 * The processes to stop: { found: [{ pid, cwd, wt, age, mem, start, record }], ... }, or { error, code }. scope is { only } or
 * { under }, minAge in seconds. A process is left alone when it is this script, its parent, the agent or above them, an
 * agent itself, or too young. In a sweep (not --in) also when a live agent started it or a record owned by a live session
 * and not past its time holds it or one of its parents.
 */
export function find(sys, dir, me, { scope, minAge }) {
  const rows = sys.table(), cwds = sys.cwds?.() ?? null;
  if (!rows) return { error: "Can't read the process list here (ps failed), so nothing was changed.", code: 1 };
  if (!cwds) return { error: `Can't read where processes run on ${sys.platform} (Linux has /proc), so nothing was changed. Stop one by hand with \`stop <pid>\` after the person says yes.`, code: 1 };
  const seen = survey(sys, dir, me);
  if (!seen) return { error: "Can't read the process list here (ps failed), so nothing was changed.", code: 1 };
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  const agents = rows.filter((r) => isAgent(r.args)).map((r) => r.pid);
  const never = new Set([...guarded(sys), ...agents].flatMap((pid) => [pid, ...ancestors(byPid, pid)]));
  const owned = new Set(scope.only ? [] : [...agents, ...seen.filter((r) => !r.stale).map((r) => r.pid)]);
  const wtOf = (cwd) => {
    if (scope.only) { const c = norm(cwd.replace(/ \(deleted\)$/, "")), only = norm(scope.only); return c === only || c.startsWith(`${only}/`) ? scope.only : null; }
    const wt = worktreeOf(cwd);
    return wt && norm(wt).startsWith(`${norm(scope.under)}/`) ? wt : null;
  };
  const inside = rows.filter((r) => cwds.has(r.pid) && wtOf(cwds.get(r.pid)) && !never.has(r.pid)
    && !owned.has(r.pid) && !ancestors(byPid, r.pid).some((p) => owned.has(p)));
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
const line = (p) => `- pid ${p.pid} · ${age(p.ms)} · ${p.mem ? `${Math.round(p.mem / 1024)} MB · ` : ""}${basename(p.wt)}${p.cwd.endsWith(" (deleted)") ? " (removed)" : ""} · ${printable(p.args, { bare: true, max: 100, none: "no command" })}`;

/** `stop worktrees`: lists what runs in the worktrees, asks (or takes --yes), stops it, and says what is left. */
export async function stopWorktrees(sys, log, { dir, me, flags, ask, stopCmd }) {
  const hours = flags.older === undefined ? null : Number(flags.older);
  if (hours !== null && !(hours >= 0)) return fail(log, "--older takes hours, 0 or more", 2);
  const scope = flags.in !== undefined ? oneWorktree(sys, dir, flags.in) : repoWorktrees(sys, dir);
  if (scope.error) return fail(log, scope.error, 2);
  const minAge = (hours ?? (scope.only ? 0 : OLDER_HOURS)) * 3600;
  const result = find(sys, dir, me, { scope, minAge });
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
  const left = find(sys, dir, me, { scope, minAge }).found ?? [];
  log(left.length ? `Still running there: ${left.length}.` : "Nothing is left running there.");
  return refused.length || left.length ? 1 : 0;
}
