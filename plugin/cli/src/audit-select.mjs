#!/usr/bin/env node
// Selects the audit units a pass must review (#3659): the smallest defensible queue from the last complete baseline
// per queue, a new frozen inventory, its explicit cutoff time and its effective policy hash. Pure and offline: it
// fetches, schedules and calls nothing, and never repairs a journal (the journal check owns integrity).
// Rules: BlueprintLibrary research/au0-audit-pack, "Incremental selection and history" and thread contract D.
// Usage:  node audit-select.mjs <journal.json> <inventory.json>   prints the selection as JSON;
//         exit 1 when recovery is required, 2 on bad input
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The five audit queues: decisions, libraries, custom code, staleness and claims. */
export const QUEUES = ["A", "B", "C", "D", "E"];
/** Days until an unchanged open watch is due for its next review. */
export const RECHECK_DAYS = 7;
const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const sortedUnique = (xs) => [...new Set(xs)].sort();

function at(iso, what) {
  const t = Date.parse(iso ?? "");
  if (!Number.isFinite(t)) throw new TypeError(`${what} is not a time: ${iso}`);
  return t;
}

/** Refuses an inventory without units in known queues or an explicit cutoff, rather than guessing a baseline. */
function checkInventory(inv, what) {
  if (!inv || typeof inv.units !== "object" || inv.units === null) throw new TypeError(`${what} has no units`);
  at(inv.cutoff, `${what}.cutoff`);
  for (const [id, u] of Object.entries(inv.units)) {
    if (!QUEUES.includes(u?.queue)) throw new TypeError(`${what}: unit ${id} has no queue in ${QUEUES.join("")}`);
  }
}

/** Each consumer's dependencies as one comparable key. */
function depKeys(edges) {
  const by = new Map();
  for (const [consumer, dep] of edges ?? []) by.set(consumer, [...(by.get(consumer) ?? []), dep]);
  return new Map([...by].map(([c, deps]) => [c, sortedUnique(deps).join("\n")]));
}

/** Consumers of each unit over every edge set given, so a deleted edge still leads to its old consumer. */
function consumersOf(...edgeSets) {
  const by = new Map();
  for (const edges of edgeSets) for (const [consumer, dep] of edges ?? []) {
    if (!by.has(dep)) by.set(dep, new Set());
    by.get(dep).add(consumer);
  }
  return by;
}

/** Every unit reachable from the seeds through its consumers, visited once; the value is the unit that reached it. */
function reach(seeds, consumers) {
  const via = new Map(sortedUnique(seeds).map((id) => [id, null]));
  const todo = [...via.keys()];
  while (todo.length) {
    const id = todo.shift();
    for (const c of [...(consumers.get(id) ?? [])].sort()) {
      if (!via.has(c)) {
        via.set(c, id);
        todo.push(c);
      }
    }
  }
  return via;
}

/** Contract D's current(t) for every topic: reviewed, checked, dated, and today inside its check window. */
function researchDue(obs, today) {
  const topics = Array.isArray(obs?.topics) ? obs.topics : [];
  if (!topics.length) return true;
  return topics.some((t) => !(t?.status === "reviewed" && ["passed", "fixed"].includes(t.check)
    && DATE.test(t.checked_on ?? "") && DATE.test(t.recheck_on ?? "")
    && t.checked_on <= today && today < t.recheck_on));
}

/**
 * Why a watch fires at this cutoff, or null. Facts compare by digest only, never by poll time or byte size, and a
 * missing, failed or expired observation fires instead of passing as unchanged.
 */
export function fire(watch, old, now, cutoff, feeds = {}) {
  if (watch.feed && !feeds[watch.feed]) return { reason: `missing: feed ${watch.feed} absent`, fingerprint: `feed:${watch.feed}`, missing: true };
  if (watch.kind === "deadline") {
    return at(watch.due, `watch due`) <= cutoff ? { reason: "deadline", fingerprint: `due:${watch.due}` } : null;
  }
  if (!now) return { reason: old ? "missing: no longer observed" : "missing: never observed", fingerprint: "absent", missing: true };
  if (now.failed) return { reason: "missing: observation failed", fingerprint: "failed", missing: true };
  if (now.expiresAt && at(now.expiresAt, "observation expiresAt") <= cutoff) {
    return { reason: "missing: observation expired", fingerprint: `expired:${now.expiresAt}`, missing: true };
  }
  if (watch.kind === "deferred" && now.met === true) return { reason: "deferred condition met", fingerprint: `met:${now.digest}` };
  if (watch.kind === "route" && now.qualifiedUntil && at(now.qualifiedUntil, "qualifiedUntil") <= cutoff) {
    return { reason: "qualification expired", fingerprint: `qualification:${now.qualifiedUntil}` };
  }
  if (watch.kind === "research" && researchDue(now, new Date(cutoff).toISOString().slice(0, 10))) {
    return { reason: "research not current", fingerprint: `research:${now.digest}` };
  }
  if (old?.digest !== now.digest) return { reason: "changed", fingerprint: `changed:${now.digest}` };
  return null;
}

/** Seeds from changed units, edge sets and gaps against one baseline (null: none), each with its reasons. */
function unitSeeds(base, next) {
  const seeds = new Map();
  const add = (id, why) => seeds.set(id, [...(seeds.get(id) ?? []), why]);
  for (const id of sortedUnique([...Object.keys(base.units), ...Object.keys(next.units)])) {
    const o = base.units[id], n = next.units[id];
    if (!o) add(id, "new");
    else if (!n || (n.status === "retired" && o.status !== "retired")) add(id, "retired");
    else if (o.digest !== n.digest) add(id, "edited");
    else if (o.status !== n.status) add(id, `status ${o.status} to ${n.status}`);
  }
  const oldDeps = depKeys(base.edges), newDeps = depKeys(next.edges);
  for (const id of sortedUnique([...oldDeps.keys(), ...newDeps.keys()])) {
    if (oldDeps.get(id) !== newDeps.get(id)) add(id, "edges changed");
  }
  for (const id of next.gaps ?? []) add(id, "unresolved gap");
  return { seeds, add };
}

/** Compares the new inventory to one baseline run: seeds, the reverse walk, fired watches and the open-watch state. */
function compare(run, next, cutoff) {
  const base = run?.inventory ?? { units: {}, edges: [], observations: {}, open: {} };
  const { seeds, add } = unitSeeds(base, next);
  const open = {}, observations = new Map(), missing = [];
  for (const [wid, w] of Object.entries(next.watches ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const old = base.observations?.[w.key], now = next.observations?.[w.key];
    const f = fire(w, old, now, cutoff, next.feeds ?? {});
    if (!f) continue;
    if (f.missing) missing.push(w.unit);
    const prev = base.open?.[wid];
    const same = prev?.fingerprint === f.fingerprint;
    // A still-open watch keeps its first sighting and buys no review until its next due date.
    if (same && at(prev.nextDue, `open ${wid}.nextDue`) > cutoff) {
      open[wid] = prev;
      continue;
    }
    const days = Number.isFinite(w.recheckDays) ? w.recheckDays : RECHECK_DAYS;
    open[wid] = { fingerprint: f.fingerprint, firstSeen: same ? prev.firstSeen : next.cutoff, nextDue: new Date(cutoff + days * DAY_MS).toISOString() };
    add(w.unit, `watch ${wid}: ${f.reason}`);
    observations.set(w.unit, [...(observations.get(w.unit) ?? []), { watch: wid, reason: f.reason, old: old ?? null, new: now ?? null }]);
  }
  const consumers = consumersOf(base.edges, next.edges);
  return { base, seeds, observations, open, via: reach([...seeds.keys()], consumers), noCarry: new Set(reach(missing, consumers).keys()) };
}

/** True when an edge, watch or gap names a unit the inventory doesn't hold. */
function dangling(next) {
  const known = (id) => Object.hasOwn(next.units, id);
  return (next.edges ?? []).some((e) => !e.every(known))
    || Object.values(next.watches ?? {}).some((w) => !known(w.unit))
    || (next.gaps ?? []).some((id) => !known(id));
}

/** Why a queue must refresh in full against its baseline run; empty means a delta is defensible. */
function fullReasons(run, next) {
  const reasons = [];
  if (!run) reasons.push("no complete baseline");
  if (next.ancestry !== "proved") reasons.push("ancestry unproved");
  if (next.scope !== "reconciled" || dangling(next)) reasons.push("scope unreconciled");
  if (run && run.inventory.pack !== next.pack) reasons.push("pack changed");
  if (run && run.inventory.policy !== next.policy) reasons.push("policy changed");
  return reasons;
}

/** What one queue selects and carries against its own last complete baseline. */
function selectQueue(q, run, next, cmp, out) {
  const full = fullReasons(run, next);
  out.queues[q] = { mode: full.length ? "full" : "delta", base: run?.id ?? null, reasons: full };
  const mine = (id) => (next.units[id] ?? cmp.base.units[id]).queue === q;
  for (const [wid, w] of Object.entries(next.watches ?? {})) if (cmp.open[wid] && Object.hasOwn(next.units, w.unit) && mine(w.unit)) out.open[wid] = cmp.open[wid];
  for (const id of cmp.noCarry) if (next.units[id] && mine(id)) out.noCarry.push(id);
  for (const id of sortedUnique([...Object.keys(cmp.base.units), ...Object.keys(next.units)]).filter(mine)) {
    const observations = cmp.observations.get(id) ?? [];
    if (full.length) out.selected.push({ id, queue: q, why: full, observations });
    else if (cmp.via.has(id)) out.selected.push({ id, queue: q, why: cmp.seeds.get(id) ?? [`consumer of ${cmp.via.get(id)}`], observations });
    // A carried result points to the review that produced it; it is never counted as examined in this pass.
    else if (next.units[id] && !cmp.noCarry.has(id)) out.carried.push({ id, queue: q, from: cmp.base.units[id].reviewedIn ?? run.id });
  }
}

/**
 * Selects the units to review from a verified journal projection ({ integrity, runs: [{ id, complete, inventory }] })
 * and the new inventory. Returns mode full, delta or recovery-required with per-queue baselines, the selected units
 * with their reasons and old and new observations, carried units, units that may not carry, and the open-watch state.
 */
export function select(journal, next) {
  if (journal?.integrity !== "verified") {
    return {
      mode: "recovery-required",
      reasons: [`journal integrity ${journal?.integrity ?? "unknown"}: recover from a trusted checkpoint before a new baseline`],
      sealable: false, queues: {}, selected: [], carried: [], noCarry: [], open: {},
    };
  }
  checkInventory(next, "inventory");
  const cutoff = at(next.cutoff, "inventory.cutoff");
  const runs = Array.isArray(journal.runs) ? journal.runs : [];
  const compared = new Map();
  const out = { queues: {}, selected: [], carried: [], noCarry: [], open: {} };
  for (const q of QUEUES) {
    const run = runs.findLast((r) => Array.isArray(r?.complete) && r.complete.includes(q)) ?? null;
    if (run) checkInventory(run.inventory, `run ${run.id}`);
    const key = run?.id ?? null;
    if (!compared.has(key)) compared.set(key, compare(run, next, cutoff));
    selectQueue(q, run, next, compared.get(key), out);
  }
  const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const modes = Object.values(out.queues).map((q) => q.mode);
  return {
    mode: modes.every((m) => m === "full") ? "full" : "delta",
    reasons: sortedUnique(Object.values(out.queues).flatMap((q) => q.reasons)),
    sealable: true,
    queues: out.queues,
    selected: out.selected.sort(byId),
    carried: out.carried.sort(byId),
    noCarry: sortedUnique(out.noCarry),
    open: Object.fromEntries(Object.entries(out.open).sort(([a], [b]) => (a < b ? -1 : 1))),
  };
}

function main(argv) {
  const [journalFile, inventoryFile] = argv.slice(2);
  if (!journalFile || !inventoryFile) {
    process.stderr.write("usage: node audit-select.mjs <journal.json> <inventory.json>\n");
    return 2;
  }
  let result;
  try {
    result = select(JSON.parse(readFileSync(journalFile, "utf8")), JSON.parse(readFileSync(inventoryFile, "utf8")));
  } catch (e) {
    process.stderr.write(`audit-select: ${e.message}\n`);
    return 2;
  }
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  return result.mode === "recovery-required" ? 1 : 0;
}

/** True when node started this file, also through a symlink (as in check-research.mjs, #506). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file (a REPL, a loader's stand-in) isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv);
