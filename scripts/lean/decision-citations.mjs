#!/usr/bin/env node
// #2562: rule 4 compliance, counted only on pull requests that change a decision file. Each changed
// `docs/decisions/<id>.md` is one citation the PR should make: "matching" when its body cites that exact id
// (`decision <id>` or `docs/decisions/<id>.md`), "missing" when it doesn't, so a cite of another decision or a bare
// "docs/decisions/" earns nothing. A PR with no changed decision file is skipped, not counted. A PR whose body the
// record doesn't hold counts "unknown", as in #2479's usage.mjs, and unknown is never observed.
// The frozen table in docs/decisions.md has no per-row file, so only the per-decision files count.
//   node scripts/lean/decision-citations.mjs [--json] <records.json>
// Input: { "records": [ { "window": "before" | "after" (optional), "changed": ["path", ...], "body": "..." | null } ] }
// A window with no eligible record is "unmeasured". Output holds counts only: no ids, paths or body text.
// Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = "usage: decision-citations.mjs [--json] <records.json>";
export const WINDOWS = ["before", "after"];
const DECISION_FILE = /^docs\/decisions\/(\d+-\d+)\.md$/;

class InputError extends Error {}

const zero = () => ({ eligible: 0, matching: 0, missing: 0, unknown: 0 });
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The decision ids a record's changed paths add, edit or remove, in order and once each. */
export function changedIds(changed) {
  return [...new Set(changed.map((p) => DECISION_FILE.exec(p)?.[1]).filter(Boolean))];
}

/** True when `body` cites exactly `id`: a cite of id 2562-1 never matches 2562-10 or 12562-1. */
export function cites(body, id) {
  const e = escape(id);
  return new RegExp(`(?:\\bdecision\\s+|docs/decisions/)${e}(?![\\d-])`, "i").test(body);
}

function check(record, i) {
  const where = `records[${i}]`;
  if (!record || typeof record !== "object") throw new InputError(`${where}: expected an object`);
  if (!Array.isArray(record.changed) || record.changed.some((p) => typeof p !== "string")) {
    throw new InputError(`${where}.changed: expected an array of paths`);
  }
  if (record.window !== undefined && !WINDOWS.includes(record.window)) throw new InputError(`${where}.window: expected before or after`);
  if (record.body !== undefined && record.body !== null && typeof record.body !== "string") {
    throw new InputError(`${where}.body: expected a string or null`);
  }
}

function add(totals, record, ids) {
  totals.eligible += 1;
  for (const id of ids) {
    if (typeof record.body !== "string") totals.unknown += 1;
    else totals[cites(record.body, id) ? "matching" : "missing"] += 1;
  }
}

/** Counts over every record, and per window; a window with no eligible record is "unmeasured". */
export function countCitations(input) {
  if (!input || !Array.isArray(input.records)) throw new InputError("records: expected an array");
  const all = { ...zero(), skipped: 0 };
  const windows = Object.fromEntries(WINDOWS.map((w) => [w, zero()]));
  input.records.forEach((record, i) => {
    check(record, i);
    const ids = changedIds(record.changed);
    if (!ids.length) return void (all.skipped += 1);
    add(all, record, ids);
    if (record.window) add(windows[record.window], record, ids);
  });
  for (const w of WINDOWS) if (!windows[w].eligible) windows[w] = "unmeasured";
  return { ...all, windows };
}

const line = (t) => `${t.eligible} eligible PRs: ${t.matching} matching, ${t.missing} missing, ${t.unknown} unknown citations`;

/** Plain-text report: counts only. */
export function format(result) {
  const out = [`decision citations: ${line(result)}; ${result.skipped} PRs changed no decision file`];
  for (const w of WINDOWS) out.push(`  ${w}: ${result.windows[w] === "unmeasured" ? "unmeasured" : line(result.windows[w])}`);
  out.push("  (unknown: the record doesn't hold the PR body; it is not observed)");
  return `${out.join("\n")}\n`;
}

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length !== 1 || files[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = countCitations(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`decision-citations: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
