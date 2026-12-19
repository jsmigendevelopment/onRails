#!/usr/bin/env node
// #3103 slice 2 (M1): time from integration (a merge to aimain) to first stable availability (the first successful
// promotion that carries the merged revision). It reads only its input file: no network, no logs, no other files.
//   node scripts/lean/stable-delay.mjs [--json] <input.json>
// Input:
//   { "kits": [ { "name": "onrails",
//                 "merges":     [ { "revision": "<id>", "at": "<ISO UTC>" } ],
//                 "promotions": [ { "at": "<ISO UTC>", "status": "succeeded" | "failed", "revisions": ["<id>"] } ] } ] }
// Rules:
// - A merged revision is delivered at the earliest successful promotion that carries it. A later promotion carrying it
//   again adds nothing to the delay; it is counted as a repeat delivery.
// - Failed promotions deliver nothing. They are counted, never measured.
// - A merged revision that no successful promotion carries is unpromoted: counted separately, never a zero delay.
// - A promoted revision with no merge in the input is counted as "not integrated here", never measured.
// - A kit with no delivered revision has no delay (null): unmeasured, not zero. No kits at all is refused.
// - A revision merged twice in one kit, or promoted before it merged, is refused.
// Output holds kit names and counts only: no revisions, times, paths or project identities. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = "usage: stable-delay.mjs [--json] <input.json>";
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;
const KIT = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const STATUSES = new Set(["succeeded", "failed"]);

export class InputError extends Error {}

function instant(value, where) {
  const ms = typeof value === "string" && UTC.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(ms)) throw new InputError(`${where}: expected an ISO UTC time ending in Z`);
  return ms;
}

function revision(value, where) {
  if (typeof value !== "string" || value.length === 0) throw new InputError(`${where}: expected a non-empty string`);
  return value;
}

function list(value, where) {
  if (!Array.isArray(value)) throw new InputError(`${where}: expected an array`);
  return value;
}

const round = (n) => Math.round(n * 100) / 100;

/** Total, mean, median, min and max of minute delays; null when there are none (unmeasured, not zero). */
function stats(minutes) {
  if (minutes.length === 0) return null;
  const sorted = [...minutes].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const total = sorted.reduce((s, m) => s + m, 0);
  return {
    total: round(total),
    mean: round(total / sorted.length),
    median: round(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2),
    min: round(sorted[0]),
    max: round(sorted[sorted.length - 1]),
  };
}

function measureKit(kit, k) {
  const where = `kits[${k}]`;
  if (!kit || typeof kit !== "object") throw new InputError(`${where}: expected an object`);
  if (typeof kit.name !== "string" || !KIT.test(kit.name)) throw new InputError(`${where}.name: expected a kit name (lowercase letters, digits, . _ -)`);

  const merged = new Map();
  list(kit.merges, `${where}.merges`).forEach((m, i) => {
    const at = `${where}.merges[${i}]`;
    if (!m || typeof m !== "object") throw new InputError(`${at}: expected an object`);
    const rev = revision(m.revision, `${at}.revision`);
    if (merged.has(rev)) throw new InputError(`${at}.revision: merged twice in this kit`);
    merged.set(rev, instant(m.at, `${at}.at`));
  });

  const promotions = list(kit.promotions, `${where}.promotions`).map((p, i) => {
    const at = `${where}.promotions[${i}]`;
    if (!p || typeof p !== "object") throw new InputError(`${at}: expected an object`);
    if (!STATUSES.has(p.status)) throw new InputError(`${at}.status: expected "succeeded" or "failed"`);
    const revisions = list(p.revisions, `${at}.revisions`).map((r, j) => revision(r, `${at}.revisions[${j}]`));
    return { index: i, at: instant(p.at, `${at}.at`), succeeded: p.status === "succeeded", revisions: [...new Set(revisions)] };
  });

  const firstDelivery = new Map();
  let repeats = 0;
  const notIntegrated = new Set();
  const ordered = promotions.filter((p) => p.succeeded).sort((a, b) => a.at - b.at || a.index - b.index);
  for (const p of ordered) {
    for (const rev of p.revisions) {
      if (!merged.has(rev)) { notIntegrated.add(rev); continue; }
      if (p.at < merged.get(rev)) throw new InputError(`${where}.promotions[${p.index}]: promoted a revision before it merged`);
      if (firstDelivery.has(rev)) repeats += 1;
      else firstDelivery.set(rev, p.at);
    }
  }

  const minutes = [...firstDelivery].map(([rev, at]) => (at - merged.get(rev)) / 60000);
  return {
    name: kit.name,
    merged: merged.size,
    delivered: firstDelivery.size,
    unpromoted: merged.size - firstDelivery.size,
    delayMinutes: stats(minutes),
    promotions: { succeeded: ordered.length, failed: promotions.length - ordered.length },
    repeatDeliveries: repeats,
    notIntegratedHere: notIntegrated.size,
    _minutes: minutes,
  };
}

/** Per-kit and total time from merge to first stable availability. Throws InputError on bad input. */
export function stableDelay(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new InputError("input: expected an object");
  const kits = list(input.kits, "kits");
  if (kits.length === 0) throw new InputError("kits: no kits supplied, nothing to measure");
  const measured = kits.map(measureKit);
  const seen = new Set();
  measured.forEach((m, k) => {
    if (seen.has(m.name)) throw new InputError(`kits[${k}].name: supplied twice`);
    seen.add(m.name);
  });
  const sum = (key) => measured.reduce((s, m) => s + m[key], 0);
  const total = {
    kits: measured.length,
    merged: sum("merged"),
    delivered: sum("delivered"),
    unpromoted: sum("unpromoted"),
    delayMinutes: stats(measured.flatMap((m) => m._minutes)),
    promotions: { succeeded: measured.reduce((s, m) => s + m.promotions.succeeded, 0), failed: measured.reduce((s, m) => s + m.promotions.failed, 0) },
    repeatDeliveries: sum("repeatDeliveries"),
    notIntegratedHere: sum("notIntegratedHere"),
  };
  return { kits: measured.map(({ _minutes, ...rest }) => rest), total };
}

function delayLine(d) {
  if (d === null) return "time to first stable: unmeasured (no delivered change)";
  return `time to first stable: total ${d.total} min, mean ${d.mean}, median ${d.median}, min ${d.min}, max ${d.max}`;
}

function block(label, r) {
  return [
    `${label}: delivered ${r.delivered} of ${r.merged} merged changes, unpromoted ${r.unpromoted}`,
    `  ${delayLine(r.delayMinutes)}`,
    `  promotions: ${r.promotions.succeeded} succeeded, ${r.promotions.failed} failed; repeat deliveries ${r.repeatDeliveries}; promoted but not integrated here ${r.notIntegratedHere}`,
  ];
}

/** Plain-text report: kit names and counts only. */
export function formatDelay(result) {
  const lines = result.kits.flatMap((k) => block(`kit ${k.name}`, k));
  lines.push(...block(`total (${result.total.kits} kits)`, result.total));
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
    const result = stableDelay(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : formatDelay(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`stable-delay: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
