#!/usr/bin/env node
// #3103 slice 1: count the changes each promotion to the stable branch delivered, per kit and per UTC day.
// A promotion is one attempt to move merged revisions onto stable. Only successful promotions deliver changes; failed
// or cancelled ones are counted as events and contribute no change. A revision promoted twice (the same merged change
// in two promotions) counts once in the day and kit totals, while each promotion event is still shown on its own.
// With no successful promotion supplied, the change totals are null (unmeasured), never zero.
// It reads only its input file: no network, no logs, no other files. Output holds kit names and counts only: never
// revisions, timestamps beyond the UTC day, paths or project identities.
//   node scripts/lean/stable-batches.mjs [--json] <input.json>
//   example input: { "kits": [ { "name": "onrails", "promotions": [
//     { "at": "2026-12-10T09:00:00Z", "status": "success", "revisions": ["a1", "b2"] },
//     { "at": "2026-12-10T15:00:00Z", "status": "success", "revisions": ["b2", "c3"] } ] } ] }
//   prints: onrails 2026-12-10: 3 changes from 2 successful promotions (#1: 2 changes, 2 new; #2: 2 changes, 1 new)
// Exit 0: measured. Exit 1: input valid but nothing measured (no successful promotion). Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = "usage: stable-batches.mjs [--json] <input.json>";
const STATUSES = new Set(["success", "failure", "cancelled"]);
const KIT_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const TOP_KEYS = new Set(["kits"]);
const KIT_KEYS = new Set(["name", "promotions"]);
const PROMOTION_KEYS = new Set(["at", "status", "revisions"]);

export class InputError extends Error {}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function onlyKeys(value, allowed, path) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new InputError(`${path}${path ? "." : ""}${key}: not accepted`);
  }
}

function parsePromotion(p, path) {
  if (!isObject(p)) throw new InputError(`${path}: must be an object`);
  onlyKeys(p, PROMOTION_KEYS, path);
  if (typeof p.at !== "string" || Number.isNaN(Date.parse(p.at))) throw new InputError(`${path}.at: must be an ISO timestamp`);
  if (!STATUSES.has(p.status)) throw new InputError(`${path}.status: must be success, failure or cancelled`);
  if (!Array.isArray(p.revisions)) throw new InputError(`${path}.revisions: must be an array`);
  p.revisions.forEach((r, i) => {
    if (typeof r !== "string" || r.trim() === "") throw new InputError(`${path}.revisions[${i}]: must be a non-empty string`);
  });
  if (p.status === "success" && p.revisions.length === 0) {
    throw new InputError(`${path}.revisions: a successful promotion must name at least one revision`);
  }
  const ms = Date.parse(p.at);
  return { ms, day: new Date(ms).toISOString().slice(0, 10), success: p.status === "success", revisions: [...new Set(p.revisions)] };
}

/** Validates the input and returns { kits: [{ name, promotions: [...] }] }. Errors name a field path, never a value. */
export function parseInput(input) {
  if (!isObject(input)) throw new InputError("input: must be an object");
  onlyKeys(input, TOP_KEYS, "");
  if (!Array.isArray(input.kits)) throw new InputError("kits: must be an array");
  const seen = new Set();
  return {
    kits: input.kits.map((kit, k) => {
      const path = `kits[${k}]`;
      if (!isObject(kit)) throw new InputError(`${path}: must be an object`);
      onlyKeys(kit, KIT_KEYS, path);
      if (typeof kit.name !== "string" || !KIT_NAME.test(kit.name)) throw new InputError(`${path}.name: must be a plain kit name`);
      if (seen.has(kit.name)) throw new InputError(`${path}.name: appears twice`);
      seen.add(kit.name);
      if (!Array.isArray(kit.promotions)) throw new InputError(`${path}.promotions: must be an array`);
      return { name: kit.name, promotions: kit.promotions.map((p, i) => parsePromotion(p, `${path}.promotions[${i}]`)) };
    }),
  };
}

/** Per-kit counts: each promotion event, each UTC day's distinct delivered changes, and the kit total. */
function measureKit(kit) {
  const ordered = kit.promotions.map((p, i) => ({ ...p, i })).sort((a, b) => a.ms - b.ms || a.i - b.i);
  const delivered = new Set();
  const days = new Map();
  const events = [];
  let failed = 0;
  for (const p of ordered) {
    const day = days.get(p.day) ?? { day: p.day, successful: 0, failed: 0, revisions: new Set() };
    days.set(p.day, day);
    if (!p.success) {
      failed += 1;
      day.failed += 1;
      events.push({ promotion: events.length + 1, day: p.day, status: "failed", changes: 0, newChanges: 0 });
      continue;
    }
    const fresh = p.revisions.filter((r) => !delivered.has(r));
    fresh.forEach((r) => delivered.add(r));
    p.revisions.forEach((r) => day.revisions.add(r));
    day.successful += 1;
    events.push({ promotion: events.length + 1, day: p.day, status: "success", changes: p.revisions.length, newChanges: fresh.length });
  }
  const successful = ordered.length - failed;
  return {
    name: kit.name,
    promotions: { supplied: ordered.length, successful, failed },
    events,
    days: [...days.values()].map((d) => ({
      day: d.day,
      successfulPromotions: d.successful,
      failedPromotions: d.failed,
      changes: d.successful === 0 ? null : d.revisions.size,
    })),
    changes: successful === 0 ? null : delivered.size,
  };
}

/**
 * Counts the changes delivered by each promotion. Overall totals add the kits; a revision belongs to its kit, so the
 * same identifier in two kits is two changes. measured is false when no successful promotion was supplied.
 */
export function stableBatches(input) {
  const kits = parseInput(input).kits.map(measureKit);
  const successful = kits.reduce((n, k) => n + k.promotions.successful, 0);
  return {
    measured: successful > 0,
    kits,
    totals: {
      kits: kits.length,
      promotions: kits.reduce((n, k) => n + k.promotions.supplied, 0),
      successfulPromotions: successful,
      failedPromotions: kits.reduce((n, k) => n + k.promotions.failed, 0),
      changes: successful === 0 ? null : kits.reduce((n, k) => n + (k.changes ?? 0), 0),
    },
  };
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Plain-text report: kit names and counts only. */
export function formatBatches(result) {
  if (!result.measured) {
    const t = result.totals;
    return `unmeasured: no successful promotion in ${plural(t.kits, "kit")} (${plural(t.promotions, "promotion")} supplied, ${t.failedPromotions} failed); changes are unknown, not zero\n`;
  }
  const lines = [];
  for (const kit of result.kits) {
    for (const d of kit.days) {
      const events = kit.events.filter((e) => e.day === d.day)
        .map((e) => (e.status === "failed" ? `#${e.promotion}: failed` : `#${e.promotion}: ${plural(e.changes, "change")}, ${e.newChanges} new`));
      const head = d.changes === null
        ? `${kit.name} ${d.day}: unmeasured, no successful promotion`
        : `${kit.name} ${d.day}: ${plural(d.changes, "change")} from ${plural(d.successfulPromotions, "successful promotion")}`;
      lines.push(`${head} (${events.join("; ")})`);
    }
    lines.push(kit.changes === null
      ? `${kit.name} total: unmeasured, no successful promotion`
      : `${kit.name} total: ${plural(kit.changes, "change")} delivered by ${plural(kit.promotions.successful, "successful promotion")}, ${kit.promotions.failed} failed`);
  }
  const t = result.totals;
  lines.push(`all kits: ${plural(t.changes, "change")} delivered by ${plural(t.successfulPromotions, "successful promotion")} across ${plural(t.kits, "kit")}, ${t.failedPromotions} failed`);
  return `${lines.join("\n")}\n`;
}

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length !== 1 || files[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  let result;
  try {
    result = stableBatches(JSON.parse(readFileSync(files[0], "utf8")));
  } catch (error) {
    const known = error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT";
    if (!known) throw error;
    // The reason names a field path, never the input's values or its path.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`stable-batches: ${reason}\n`);
    return 2;
  }
  process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : formatBatches(result));
  return result.measured ? 0 : 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
