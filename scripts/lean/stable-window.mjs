#!/usr/bin/env node
// #3103 slice 3 (M1, docs/lean-core.md): integration day versus delivery day around a release. It builds the two
// release days with release-days.mjs (releaseWindows) and reads merges with compare-windows.mjs (parseInput), both
// unchanged, so a merged PR means exactly what it means there and the integration counts equal the release-days report.
// A PR is integrated on the day it merged and delivered on the day of its first successful promotion to stable at or
// after that merge. Each PR is counted once overall (per repository and number), whatever days it touches:
//   - same day:           integrated and delivered in the same window;
//   - crossed release:    integrated before the release, delivered after it;
//   - delivered later:    integrated in a window, first delivered after the "after" window ends;
//   - pending:            integrated in a window, its repository's promotions observed, no delivery;
//   - unmeasured:         integrated in a window, its repository has no "promotions" field (never counted as pending);
//   - merged earlier:     merged before the "before" window, delivered inside a window.
// A failed promotion delivers nothing. It reads only its input file: no network, no logs, no other files.
// Output holds counts only: no names, titles, times, paths or identities.
//   node scripts/lean/stable-window.mjs [--json] <input.json>
// Input: release-days.mjs input, where each repository may add
//   "promotions": [ { "at": "<ISO UTC>", "status": "succeeded" | "failed", "numbers": [12, 13] } ]
// Example: PR 1 merges 5 minutes before the release and reaches stable 10 minutes after it gives
//   before: integrations 1, deliveries 0 / after: integrations 0, deliveries 1 / distinct PRs 1 (crossed release 1)
// JSON: { status: "measured"|"unmeasured", promotions: { succeeded, failed }, before: { integrations, deliveries },
//         after: { ... }, prs: { distinct, sameDay, crossedRelease, deliveredLater, pending, unmeasured, mergedEarlier },
//         reconciles }
// Exit 0: at least one PR from a repository with observed promotions. Exit 1: report printed, nothing measured
// (unmeasured, never a zero success). Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { InputError, parseInput } from "./compare-windows.mjs";
import { releaseDays, releaseWindows } from "./release-days.mjs";

const USAGE = "usage: stable-window.mjs [--json] <input.json>";
const NAMES = ["before", "after"];
const STATUSES = ["succeeded", "failed"];
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;
const KINDS = ["sameDay", "crossedRelease", "deliveredLater", "pending", "unmeasured", "mergedEarlier"];

function instant(value, where) {
  const ms = typeof value === "string" && UTC.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(ms)) throw new InputError(`${where}: expected an ISO UTC time ending in Z`);
  return ms;
}

/** One repository's promotions: null when not observed, else [{ at, succeeded, numbers: Set }]. Throws InputError. */
function promotions(repo, i) {
  if (repo?.promotions === undefined) return null;
  const where = `repositories[${i}].promotions`;
  if (!Array.isArray(repo.promotions)) throw new InputError(`${where}: expected an array`);
  return repo.promotions.map((p, j) => {
    const at = `${where}[${j}]`;
    if (!p || typeof p !== "object") throw new InputError(`${at}: expected an object`);
    if (!STATUSES.includes(p.status)) throw new InputError(`${at}.status: expected succeeded or failed`);
    if (!Array.isArray(p.numbers) || !p.numbers.every((n) => Number.isInteger(n) && n >= 1)) {
      throw new InputError(`${at}.numbers: expected an array of positive integers`);
    }
    return { at: instant(p.at, `${at}.at`), succeeded: p.status === "succeeded", numbers: new Set(p.numbers) };
  });
}

/** Time of the first successful promotion at or after mergedAt that lists number; null when none. */
function firstDelivery(promoted, number, mergedAt) {
  let first = null;
  for (const p of promoted) {
    if (p.succeeded && p.at >= mergedAt && p.numbers.has(number) && (first === null || p.at < first)) first = p.at;
  }
  return first;
}

const inWindow = (at, w) => at !== null && at >= w.start && at < w.end;
const windowName = (at, windows) => NAMES.find((n) => inWindow(at, windows[n])) ?? null;

/** Integration and delivery counts per release day, and each distinct PR in exactly one kind. Throws InputError. */
export function stableWindow(input) {
  const { windows, repos } = parseInput(releaseWindows(input));
  const promoted = input.repositories.map(promotions);
  const all = promoted.flatMap((p) => p ?? []);
  const result = {
    status: "unmeasured",
    promotions: { succeeded: all.filter((p) => p.succeeded).length, failed: all.filter((p) => !p.succeeded).length },
    ...Object.fromEntries(NAMES.map((n) => [n, { integrations: 0, deliveries: 0 }])),
    prs: { distinct: 0, ...Object.fromEntries(KINDS.map((k) => [k, 0])) },
  };
  repos.forEach((repo, i) => {
    for (const [number, mergedAt] of repo.merges) {
      const merged = windowName(mergedAt, windows);
      const deliveredAt = promoted[i] === null ? null : firstDelivery(promoted[i], number, mergedAt);
      const delivered = windowName(deliveredAt, windows);
      if (merged === null && delivered === null) continue; // touches neither release day
      if (merged) result[merged].integrations += 1;
      if (delivered) result[delivered].deliveries += 1;
      let kind;
      if (merged === null) kind = "mergedEarlier";
      else if (promoted[i] === null) kind = "unmeasured";
      else if (deliveredAt === null) kind = "pending";
      else if (delivered === null) kind = "deliveredLater";
      else kind = merged === delivered ? "sameDay" : "crossedRelease";
      result.prs[kind] += 1;
      result.prs.distinct += 1;
      if (kind !== "unmeasured") result.status = "measured";
    }
  });
  const days = releaseDays(input);
  result.reconciles = NAMES.every((n) => days[n].merges === result[n].integrations)
    && KINDS.reduce((s, k) => s + result.prs[k], 0) === result.prs.distinct;
  return result;
}

/** Plain-text report: counts only. */
export function format(result) {
  const p = result.prs;
  const lines = [`promotions to stable: ${result.promotions.succeeded} succeeded, ${result.promotions.failed} failed`];
  for (const n of NAMES) lines.push(`${n}: integrations ${result[n].integrations}, deliveries ${result[n].deliveries}`);
  lines.push(`distinct PRs ${p.distinct}: same day ${p.sameDay}, crossed release ${p.crossedRelease}, delivered later ${p.deliveredLater}, `
    + `pending ${p.pending}, unmeasured ${p.unmeasured}, merged earlier ${p.mergedEarlier}`);
  if (result.status !== "measured") lines.push("unmeasured: no PR from a repository with observed promotions touches either release day");
  lines.push(result.reconciles ? "integrations reconcile with release-days.mjs" : "integrations do NOT reconcile with release-days.mjs");
  return `${lines.join("\n")}\n`;
}

// release-days.mjs doesn't export its InputError class, so its bad-input errors are recognised by class name.
const isInputError = (error) => error?.constructor?.name === "InputError" || error instanceof SyntaxError || error?.code === "ENOENT";

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length !== 1 || files[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = stableWindow(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return result.status === "measured" ? 0 : 1;
  } catch (error) {
    if (!isInputError(error)) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`stable-window: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
