#!/usr/bin/env node
// /back's first report line (#2268): hours since the last merge, from the saved `gh pr list --state all` JSON.
//   node since-merge.mjs --github <prs-all.json>   prints `Last merge: ...`, exit 0; exit 2 with a reason on bad input
// Records-only pull requests (`chore/insights-` branches) are loop activity, so they don't count.
import { readFileSync } from "node:fs";

const MAX_BYTES = 8 * 1024 * 1024;
const RECORDS_PREFIX = "chore/insights-";

function fail(reason) {
  console.error(`since-merge: ${reason}`);
  process.exit(2);
}

/** Reads the list, or exits 2: a wrong shape must never read as "no merges". */
function readList(path) {
  let bytes;
  try {
    bytes = readFileSync(path);
  } catch {
    return fail(`cannot read ${path}`);
  }
  if (bytes.length > MAX_BYTES) return fail("file is too large");
  let list;
  try {
    list = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    return fail("not JSON");
  }
  if (!Array.isArray(list)) return fail("not a list");
  const ok = list.every((p) => p && typeof p === "object" && !Array.isArray(p) && Number.isInteger(p.number) && typeof p.headRefName === "string"
    && (p.mergedAt === null || p.mergedAt === undefined || (typeof p.mergedAt === "string" && !Number.isNaN(Date.parse(p.mergedAt)))));
  return ok ? list : fail("each entry needs a number, a headRefName and a mergedAt (a time or null)");
}

/** The line for `list` at instant `now` (ms). Whole hours rounded down; minutes under an hour. */
export function sinceMerge(list, now) {
  const merged = list.filter((p) => p.mergedAt && !p.headRefName.startsWith(RECORDS_PREFIX));
  if (!merged.length) return `Last merge: none in the last ${list.length} pull requests`;
  const last = merged.reduce((a, b) => (Date.parse(b.mergedAt) > Date.parse(a.mergedAt) ? b : a));
  const at = Date.parse(last.mergedAt);
  const minutes = Math.max(0, Math.floor((now - at) / 60000));
  const age = minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`;
  const time = new Date(at).toISOString().slice(0, 16).replace("T", " ");
  return `Last merge: ${age} ago (#${last.number}, ${time} UTC)`;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== "--github") fail("usage: since-merge.mjs --github <prs-all.json>");
  console.log(sinceMerge(readList(args[1]), Date.now()));
}
