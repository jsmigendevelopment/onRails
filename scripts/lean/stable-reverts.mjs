#!/usr/bin/env node
// #3103 slice 5 (M1, docs/lean-core.md): when a reverted integration reached the owner. It reads stable-delay.mjs's
// input plus explicit reverts, and uses stableDelay unchanged to validate merges and promotions and to count the
// integration history, so a merge, a promotion and a delivery mean exactly what they mean there.
// It reads only its input file: no network, no logs, no other files.
//   node scripts/lean/stable-reverts.mjs [--json] <input.json>
// Input: stable-delay.mjs input, where each kit may add
//   "reverts": [ { "revision": "<merged revision it removes>", "at": "<ISO UTC>" } ]
// Rules:
// - A revert removes its revision from every successful promotion at or after the revert. A promotion that still
//   lists the revision then delivers nothing for it (the revision stays in history; the change is gone).
// - Retained: merged and never reverted. Only retained changes contribute to first delivery (count and minutes).
// - A reverted change is reported separately: reverted before delivery (it never reached the owner), or reverted after
//   delivery (it reached the owner first; the minutes from its merge to that first delivery are shown).
// - Integration history keeps every merge, reverted or not, and equals stable-delay.mjs's merged count.
// - A revert of a revision with no merge in the kit is counted as "not integrated here", never measured. A revision
//   reverted twice, or reverted before it merged, is refused. A kit with no delivery has null minutes: unmeasured.
// Output holds kit names and counts only: no revisions, times, paths or project identities. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { InputError, stableDelay } from "./stable-delay.mjs";

const USAGE = "usage: stable-reverts.mjs [--json] <input.json>";
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;
const round = (n) => Math.round(n * 100) / 100;

function instant(value, where) {
  const ms = typeof value === "string" && UTC.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(ms)) throw new InputError(`${where}: expected an ISO UTC time ending in Z`);
  return ms;
}

/** Total, mean, median, min and max of minutes; null when there are none (unmeasured, not zero). */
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

/** Revert times by revision for one kit; refuses a revision reverted twice. */
function reverts(kit, k) {
  const where = `kits[${k}].reverts`;
  const out = new Map();
  if (kit.reverts === undefined) return out;
  if (!Array.isArray(kit.reverts)) throw new InputError(`${where}: expected an array`);
  kit.reverts.forEach((r, i) => {
    const at = `${where}[${i}]`;
    if (!r || typeof r !== "object") throw new InputError(`${at}: expected an object`);
    if (typeof r.revision !== "string" || r.revision === "") throw new InputError(`${at}.revision: expected a non-empty string`);
    if (out.has(r.revision)) throw new InputError(`${at}.revision: reverted twice in this kit`);
    out.set(r.revision, instant(r.at, `${at}.at`));
  });
  return out;
}

function measureKit(kit, k, history) {
  const reverted = reverts(kit, k);
  const merged = new Map(kit.merges.map((m) => [m.revision, Date.parse(m.at)]));
  const ordered = kit.promotions
    .map((p, i) => ({ i, at: Date.parse(p.at), ok: p.status === "succeeded", revisions: new Set(p.revisions) }))
    .filter((p) => p.ok)
    .sort((a, b) => a.at - b.at || a.i - b.i);
  let notIntegrated = 0;
  for (const [rev, at] of reverted) {
    if (!merged.has(rev)) { notIntegrated += 1; continue; }
    if (at < merged.get(rev)) throw new InputError(`kits[${k}].reverts: reverted a revision before it merged`);
  }
  const retained = [];
  const reachedOwner = [];
  let beforeDelivery = 0;
  for (const [rev, mergedAt] of merged) {
    const revertAt = reverted.get(rev) ?? Infinity;
    const first = ordered.find((p) => p.revisions.has(rev) && p.at >= mergedAt && p.at < revertAt);
    const minutes = first ? (first.at - mergedAt) / 60000 : null;
    if (revertAt === Infinity) retained.push(minutes);
    else if (minutes === null) beforeDelivery += 1;
    else reachedOwner.push(minutes);
  }
  const delivered = retained.filter((m) => m !== null);
  return {
    name: kit.name,
    integrated: history.merged,
    retained: retained.length,
    delivered: delivered.length,
    unpromoted: retained.length - delivered.length,
    delayMinutes: stats(delivered),
    reverts: {
      total: reverted.size - notIntegrated,
      beforeDelivery,
      afterDelivery: reachedOwner.length,
      reachedOwnerMinutes: stats(reachedOwner),
      notIntegratedHere: notIntegrated,
    },
    _delivered: delivered,
    _reached: reachedOwner,
  };
}

/** Per-kit and total first delivery of retained changes, with reverts reported separately. Throws InputError. */
export function stableReverts(input) {
  const history = stableDelay(input); // validates merges, promotions and kits; its merged count is the integration history
  const measured = input.kits.map((kit, k) => measureKit(kit, k, history.kits[k]));
  const sum = (f) => measured.reduce((s, m) => s + f(m), 0);
  const total = {
    kits: measured.length,
    integrated: sum((m) => m.integrated),
    retained: sum((m) => m.retained),
    delivered: sum((m) => m.delivered),
    unpromoted: sum((m) => m.unpromoted),
    delayMinutes: stats(measured.flatMap((m) => m._delivered)),
    reverts: {
      total: sum((m) => m.reverts.total),
      beforeDelivery: sum((m) => m.reverts.beforeDelivery),
      afterDelivery: sum((m) => m.reverts.afterDelivery),
      reachedOwnerMinutes: stats(measured.flatMap((m) => m._reached)),
      notIntegratedHere: sum((m) => m.reverts.notIntegratedHere),
    },
  };
  const kits = measured.map(({ _delivered, _reached, ...rest }) => rest);
  const reconciles = kits.every((m) => m.retained + m.reverts.total === m.integrated) && total.integrated === history.total.merged;
  return { kits, total, reconciles };
}

const minutesLine = (label, d, none) => (d === null ? `${label}: unmeasured (${none})`
  : `${label}: total ${d.total} min, mean ${d.mean}, median ${d.median}, min ${d.min}, max ${d.max}`);

function block(label, r) {
  const v = r.reverts;
  return [
    `${label}: integrated ${r.integrated}, retained ${r.retained}; delivered ${r.delivered} of ${r.retained} retained, unpromoted ${r.unpromoted}`,
    `  ${minutesLine("time to first stable", r.delayMinutes, "no delivered retained change")}`,
    `  reverts ${v.total}: before delivery ${v.beforeDelivery}, after delivery ${v.afterDelivery}; reverted but not integrated here ${v.notIntegratedHere}`,
    `  ${minutesLine("reverted change reached the owner", v.reachedOwnerMinutes, "no reverted change was delivered first")}`,
  ];
}

/** Plain-text report: kit names and counts only. */
export function format(result) {
  const lines = result.kits.flatMap((k) => block(`kit ${k.name}`, k));
  lines.push(...block(`total (${result.total.kits} kits)`, result.total));
  lines.push(result.reconciles ? "integration history reconciles with stable-delay.mjs" : "integration history does NOT reconcile with stable-delay.mjs");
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
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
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
