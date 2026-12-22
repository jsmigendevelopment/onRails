#!/usr/bin/env node
// #4120 AC-4120-2, the landings: on the run's disposable local main, the first-parent history after the clean start
// holds one new merge per ticket, in ticket order, each with that ticket's approved head as its second parent.
// A ticket with no merge yet leaves the run incomplete (exit 1), never passed.
//   node scripts/mvp/merged.mjs <run-dir> [--json]
// Exit 0: every ticket landed in order. 1: a landing is missing, out of order or not the approved head. 2: bad record.
import { cli, git, report } from "./run-record.mjs";

/** The merges on main's first-parent line after `start`, oldest first: { sha, second } each. */
export function firstParentMerges(repo, start, main) {
  return git(repo, "rev-list", "--first-parent", "--reverse", "--parents", `${start}..${main}`)
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split(" "))
    .filter((shas) => shas.length > 2)
    .map(([sha, , second]) => ({ sha, second }));
}

/** AC-4120-2 (landings): two first-parent merges in order, each with its approved head as second parent. */
export function checkMerged(run) {
  const line = git(run.repo, "rev-list", "--first-parent", run.main).split("\n");
  if (!line.includes(run.start)) return { ...report("Landings on local main (AC-4120-2)", [{ ok: false, text: `start ${run.start} isn't on ${run.main}'s first-parent line` }]), merges: [] };
  const merges = firstParentMerges(run.repo, run.start, run.main);
  const rows = run.tickets.map((ticket, i) => {
    const merge = merges[i];
    const approved = ticket.review?.verdict === "approve" ? ticket.review.head : null;
    if (!merge) return { ok: false, incomplete: true, text: `${ticket.id} hasn't landed on ${run.main}: the run is incomplete` };
    const ok = Boolean(approved) && merge.second === approved;
    return { ok, text: ok ? `${ticket.id}: first-parent merge ${i + 1} ${merge.sha}, second parent ${merge.second} = approved head` : `${ticket.id}: merge ${i + 1} ${merge.sha} has second parent ${merge.second}, not the approved head ${approved ?? "(none)"}` };
  });
  if (merges.length > run.tickets.length) rows.push({ ok: false, text: `${merges.length - run.tickets.length} more merge(s) on ${run.main} than tickets` });
  return { ...report(`Landings on local ${run.main} (AC-4120-2)`, rows), merges, rows };
}

cli(import.meta.url, checkMerged);
