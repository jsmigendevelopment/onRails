#!/usr/bin/env node
// #3103 slice 5 (M1, docs/lean-core.md): when a reverted integration reached the owner (the stable branch), if ever.
// It reads the same input as stable-delay.mjs, plus each kit's explicit reverts, and measures with that script's
// reader (stableDelay) unchanged, so a merge, a promotion and a first delivery mean exactly what they mean there.
//   node scripts/lean/stable-reverts.mjs [--json] <input.json>
// Input: stable-delay.mjs input, where each kit may add
//   "reverts": [ { "revision": "<id>", "at": "<ISO UTC>" } ]   (the time the revert merged)
// Rules:
// - Integration history counts every merged change, reverted or not.
// - A change reverted at or before the first successful promotion that carries it never reached stable: it is
//   removed before delivery and contributes nothing to first delivery, even when a stale promotion still lists it.
// - A change reverted after its first delivery did reach stable: it counts as delivered, and its revert is reported
//   separately with the time it took to reach stable. A promotion after the revert does not deliver it again.
// - A kit with no "reverts" field did not observe reverts: reported as null (unmeasured), never as zero reverts.
// - A revert of a change not merged in the kit, before it merged, or twice is refused.
// Example: changes a and b merge at 10:00 and 10:10, b is reverted at 10:20, and a promotion at 10:30 lists both:
//   integrated 2, reverted 1; delivered 1 of 1 retained, 30 minutes to first stable; 1 removed before stable.
// JSON: { status, kits: [ { name, integration: { merged, reverted }, delivery: <stable-delay kit report, retained
//   changes>, reverts: { total, beforeDelivery, afterDelivery, afterDeliveryMinutes } | null } ], total }
// Output holds kit names and counts only: no revisions, times, paths or project identities.
// Exit 0: at least one kit observed reverts and delivered a retained change. Exit 1: report printed, nothing
// measured. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { InputError, stableDelay } from "./stable-delay.mjs";

const USAGE = "usage: stable-reverts.mjs [--json] <input.json>";
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;

function instant(value, where) {
  const ms = typeof value === "string" && UTC.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(ms)) throw new InputError(`${where}: expected an ISO UTC time ending in Z`);
  return ms;
}

/** Revert time per revision, or null when the kit did not observe reverts. Input already passed stableDelay. */
function revertsOf(kit, k) {
  if (kit.reverts === undefined) return null;
  const where = `kits[${k}].reverts`;
  if (!Array.isArray(kit.reverts)) throw new InputError(`${where}: expected an array`);
  const merged = new Map(kit.merges.map((m) => [m.revision, Date.parse(m.at)]));
  const reverted = new Map();
  kit.reverts.forEach((r, i) => {
    const at = `${where}[${i}]`;
    if (!r || typeof r !== "object") throw new InputError(`${at}: expected an object`);
    if (!merged.has(r.revision)) throw new InputError(`${at}.revision: not merged in this kit`);
    if (reverted.has(r.revision)) throw new InputError(`${at}.revision: reverted twice`);
    const ms = instant(r.at, `${at}.at`);
    if (ms < merged.get(r.revision)) throw new InputError(`${at}.at: before the change merged`);
    reverted.set(r.revision, ms);
  });
  return reverted;
}

/** Minutes from merge to first delivery of a reverted change, or null when its revert came first. */
function reachedBeforeRevert(kit, revision, revertAt) {
  const mergedAt = Date.parse(kit.merges.find((m) => m.revision === revision).at);
  const first = kit.promotions
    .filter((p) => p.status === "succeeded" && p.revisions.includes(revision))
    .map((p) => Date.parse(p.at))
    .filter((at) => at >= mergedAt && at < revertAt)
    .sort((a, b) => a - b)[0];
  return first === undefined ? null : (first - mergedAt) / 60000;
}

/** The kit as stable-delay.mjs should see it once reverts are applied: removed changes and post-revert listings dropped. */
function retainedKit(kit, reverted, removed) {
  const carries = (rev, at) => !reverted.has(rev) || Date.parse(at) < reverted.get(rev);
  return {
    ...kit,
    merges: kit.merges.filter((m) => !removed.has(m.revision)),
    promotions: kit.promotions.map((p) => ({ ...p, revisions: p.revisions.filter((rev) => !removed.has(rev) && carries(rev, p.at)) })),
  };
}

const round = (n) => Math.round(n * 100) / 100;
function stats(minutes) {
  if (minutes.length === 0) return null;
  const sorted = [...minutes].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const total = sorted.reduce((s, m) => s + m, 0);
  return {
    total: round(total), mean: round(total / sorted.length),
    median: round(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2),
    min: round(sorted[0]), max: round(sorted[sorted.length - 1]),
  };
}

/** Per-kit and total integration, retained delivery and reverts. Throws InputError on bad input. */
export function stableReverts(input) {
  const history = stableDelay(input); // validates kits, merges and promotions exactly as slice 2 does
  const retained = [];
  const minutes = [];
  const kits = input.kits.map((kit, k) => {
    const reverted = revertsOf(kit, k);
    const removed = new Set();
    const after = [];
    for (const [rev, at] of reverted ?? []) {
      const m = reachedBeforeRevert(kit, rev, at);
      if (m === null) removed.add(rev);
      else after.push(m);
    }
    const kitRetained = reverted === null ? kit : retainedKit(kit, reverted, removed);
    retained.push(kitRetained);
    minutes.push(...after);
    return {
      name: kit.name,
      integration: { merged: history.kits[k].merged, reverted: reverted === null ? null : reverted.size },
      delivery: stableDelay({ kits: [kitRetained] }).kits[0],
      reverts: reverted === null ? null : { total: reverted.size, beforeDelivery: removed.size, afterDelivery: after.length, afterDeliveryMinutes: stats(after) },
    };
  });
  const observed = kits.filter((k) => k.reverts !== null);
  const sum = (rows, key) => rows.reduce((s, r) => s + r[key], 0);
  const total = {
    kits: kits.length,
    integration: { merged: history.total.merged, reverted: observed.length === 0 ? null : sum(observed.map((k) => k.reverts), "total") },
    delivery: stableDelay({ kits: retained }).total,
    reverts: observed.length === 0 ? null : {
      total: sum(observed.map((k) => k.reverts), "total"),
      beforeDelivery: sum(observed.map((k) => k.reverts), "beforeDelivery"),
      afterDelivery: sum(observed.map((k) => k.reverts), "afterDelivery"),
      afterDeliveryMinutes: stats(minutes),
    },
  };
  const status = observed.some((k) => k.delivery.delivered > 0) ? "measured" : "unmeasured";
  return { status, kits, total };
}

function delayLine(d) {
  if (d === null) return "time to first stable: unmeasured (no delivered change)";
  return `time to first stable: total ${d.total} min, mean ${d.mean}, median ${d.median}, min ${d.min}, max ${d.max}`;
}

function block(label, r) {
  const reverted = r.integration.reverted === null ? "reverts not observed" : `reverted ${r.integration.reverted}`;
  const lines = [
    `${label}: integrated ${r.integration.merged} changes, ${reverted}`,
    `  retained: delivered ${r.delivery.delivered} of ${r.delivery.merged}, unpromoted ${r.delivery.unpromoted}; ${delayLine(r.delivery.delayMinutes)}`,
  ];
  if (r.reverts !== null) {
    const late = r.reverts.afterDeliveryMinutes === null ? "" : ` (mean ${r.reverts.afterDeliveryMinutes.mean} min to reach stable first)`;
    lines.push(`  reverts: ${r.reverts.beforeDelivery} removed before reaching stable, ${r.reverts.afterDelivery} after reaching stable${late}`);
  }
  return lines;
}

/** Plain-text report: kit names and counts only. */
export function formatReverts(result) {
  const lines = result.kits.flatMap((k) => block(`kit ${k.name}`, k));
  lines.push(...block(`total (${result.total.kits} kits)`, result.total));
  if (result.status !== "measured") lines.push("unmeasured: no retained change reached stable in a kit with observed reverts");
  return `${lines.join("\n")}\n`;
}

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length !== 1 || files[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = stableReverts(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : formatReverts(result));
    return result.status === "measured" ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`stable-reverts: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
