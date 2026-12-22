#!/usr/bin/env node
// #4120: replays one saved MVP run (pitch -> checked plan -> two ready tickets -> two reviewed builds -> two merges on a
// disposable local main -> read back) and prints the proof for the PR. It checks the starting point itself (AC-4120-1)
// and calls built.mjs (AC-4120-2, builds), merged.mjs (AC-4120-2, landings) and readback.mjs (AC-4120-3).
// It reports the live run's elapsed time (from run.json) and the replay's own time separately; a replay over five
// minutes fails. Reads the run directory and its repo; test and read-back commands run in throwaway worktrees.
//   node scripts/mvp/prove.mjs <run-dir> [--json]
// Exit 0: every check passes. 1: a check failed or the run is incomplete. 2: the run record can't be used.
import { checkPlan } from "../../.agents/skills/issues/scripts/plan-passes.mjs";
import { checkBuilt } from "./built.mjs";
import { checkMerged } from "./merged.mjs";
import { checkReadback } from "./readback.mjs";
import { cli, git, gitOk, loadPlan, original, parseTicket, report, show } from "./run-record.mjs";

/** The replay limit the issue sets: five minutes. */
export const REPLAY_LIMIT_S = 300;

const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const short = (sha) => sha.slice(0, 12);

/** The live run's elapsed seconds from run.json, or null when the times can't be read. */
export function liveSeconds(run) {
  const s = (Date.parse(run.endedAt) - Date.parse(run.startedAt)) / 1000;
  return Number.isFinite(s) && s > 0 ? Math.round(s) : null;
}

/** Each original ticket against its plan task: ready, same id, checks and paths, unchanged since the plan revision. */
function ticketRows(run, tasks) {
  return run.tickets.map((ticket) => {
    const task = tasks.find((t) => t.id === ticket.id);
    const text = original(run, ticket);
    const where = `${ticket.id} ${ticket.file}`;
    if (!task) return { ok: false, text: `${where}: no milestone-1 task ${ticket.id} in the plan` };
    if (text === null) return { ok: false, text: `${where}: the original ticket wasn't kept in originals/` };
    const t = parseTicket(text);
    const wrong = [
      t.status !== "ready" && `status is ${t.status ?? "missing"}, not ready`,
      t.plan !== ticket.id && `Plan: names ${t.plan ?? "nothing"}, not ${ticket.id}`,
      !same(t.checks, task.checks ?? []) && "its checks differ from the plan's",
      !same(t.files, task.files ?? []) && "its paths differ from the plan's",
      show(run.repo, run.plan.rev, ticket.file) !== text && `it isn't the ticket as committed at ${short(run.plan.rev)}`,
    ].filter(Boolean);
    const summary = `${where} = plan task ${task.id}: ${t.checks.length} check(s), paths ${t.files.join(", ")}`;
    return { ok: !wrong.length, text: wrong.length ? `${where}: ${wrong.join("; ")}` : summary };
  });
}

/** Save before reopen, sharing deferred: what this pitch asks of the plan's order and scope. */
function scopeRows(plan, tasks, run) {
  const index = (re) => run.tickets.findIndex((tk) => re.test(`${tasks.find((t) => t.id === tk.id)?.title ?? ""}`));
  const save = index(/\bsave/i);
  const reopen = index(/\breopen/i);
  const reopenTask = tasks.find((t) => t.id === run.tickets[reopen]?.id);
  const ordered = save >= 0 && reopen > save && (reopenTask?.blockedBy ?? []).includes(run.tickets[save].id);
  const deferred = (plan.deferred ?? []).some((d) => /\bshar/i.test(JSON.stringify(d)));
  const sharingBuilt = tasks.some((t) => /\bshar/i.test(`${t.title} ${t.what}`));
  return [
    { ok: ordered, text: ordered ? `save (${run.tickets[save].id}) comes before reopen (${reopenTask.id}), which is blocked by it` : "no save ticket ahead of a reopen ticket that is blocked by it" },
    { ok: deferred && !sharingBuilt, text: deferred && !sharingBuilt ? "sharing is deferred and in no milestone-1 task" : "sharing isn't deferred, or a milestone-1 task builds it" },
  ];
}

/** AC-4120-1: the clean start, session, elapsed time and checked plan, linked to both original ready tickets. */
export function checkStart(run) {
  const plan = loadPlan(run);
  const tasks = (plan.tasks ?? []).filter((t) => t.milestone === 1);
  const passes = checkPlan(plan, 5);
  const planned = [run.plan.path, ...run.tickets.map((t) => t.file), ...tasks.flatMap((t) => t.files ?? [])];
  const atStart = planned.filter((p) => show(run.repo, run.start, p) !== null);
  const started = gitOk(run.repo, "merge-base", "--is-ancestor", run.start, run.plan.rev);
  const live = liveSeconds(run);
  const rows = [
    { ok: started && !atStart.length, text: started && !atStart.length ? `clean start ${run.start}: no plan, tickets or solution files` : `start ${short(run.start)} ${started ? `already has ${atStart.join(", ")}` : "isn't an ancestor of the plan"}` },
    { ok: true, text: `session ${run.session}` },
    { ok: live !== null, text: live !== null ? `live run: ${live} s (${run.startedAt} to ${run.endedAt})` : "the live run's start and end times can't be read" },
    { ok: passes.ok, text: passes.ok ? `plan ${run.plan.path} @ ${run.plan.rev} passes plan-passes.mjs pass 5` : `plan fails plan-passes.mjs: ${passes.errors.join("; ")}` },
    { ok: tasks.length === run.tickets.length, text: `${tasks.length} milestone-1 task(s), ${run.tickets.length} ticket(s)` },
    ...ticketRows(run, tasks),
    ...scopeRows(plan, tasks, run),
  ];
  return { ...report("Start: pitch, plan and original tickets (AC-4120-1)", rows), pitch: run.pitch, rows };
}

/** The whole replay: every check in order, with the live and replay times kept apart. */
export function replay(run) {
  const t0 = process.hrtime.bigint();
  const parts = [checkStart(run), checkBuilt(run), checkMerged(run), checkReadback(run)];
  const seconds = Number(process.hrtime.bigint() - t0) / 1e9;
  const fast = seconds < REPLAY_LIMIT_S;
  const live = liveSeconds(run);
  const head = [
    "# MVP proof (#4120)",
    `Pitch: ${run.pitch}`,
    `Revisions: start ${run.start} · plan ${run.plan.rev} · final ${git(run.repo, "rev-parse", run.main)}`,
    `Live run: ${live ?? "unknown"} s · replay: ${seconds.toFixed(1)} s (${fast ? "under" : "OVER"} ${REPLAY_LIMIT_S} s)`,
    "",
  ].join("\n");
  const ok = fast && parts.every((p) => p.ok);
  return { ok, incomplete: parts.some((p) => p.incomplete), live, replaySeconds: seconds, text: `${head}${parts.map((p) => p.text).join("\n")}` };
}

cli(import.meta.url, replay);
