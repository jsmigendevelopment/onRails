#!/usr/bin/env node
// /back's research line (#2275): research issues filed versus merged, from the lists /back already saved.
//   node research-count.mjs --github <issues.json> --github <closed.json> --github <prs-all.json>
// prints `Research: <filed> filed, <merged> merged`, exit 0; exit 2 with a reason on bad input.
// "Merged" = a closed research issue whose number a merged pull request's branch names (feat/<n>- or fix/<n>-).
import { readFileSync } from "node:fs";

const MAX_BYTES = 8 * 1024 * 1024;
const CLOSED_LIMIT = 100; // the `--limit` of the closed list in board.md
const BRANCH = /^(?:feat|fix)\/(\d+)-/;

function fail(reason) {
  console.error(`research-count: ${reason}`);
  process.exit(2);
}

/** Reads one saved list, or exits 2: a wrong shape must never read as "no research". */
function readList(path, ok, what) {
  let bytes;
  try {
    bytes = readFileSync(path);
  } catch {
    return fail(`cannot read ${path}`);
  }
  if (bytes.length > MAX_BYTES) return fail(`${path} is too large`);
  let list;
  try {
    list = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    return fail(`${path} is not JSON`);
  }
  if (!Array.isArray(list)) return fail(`${path} is not a list`);
  return list.every((x) => x && typeof x === "object" && !Array.isArray(x) && ok(x)) ? list : fail(`${path}: each entry needs ${what}`);
}

const isIssue = (i) => Number.isInteger(i.number) && Array.isArray(i.labels)
  && i.labels.every((l) => l && typeof l === "object" && typeof l.name === "string");
const isPr = (p) => Number.isInteger(p.number) && typeof p.headRefName === "string"
  && (p.mergedAt === null || p.mergedAt === undefined || typeof p.mergedAt === "string");

const isResearch = (i) => i.labels.some((l) => l.name === "research");

/** The line for the open issues, the closed issues and all recent pull requests. */
export function researchCount(open, closed, prs) {
  const named = new Set();
  for (const p of prs) {
    const m = p.mergedAt ? BRANCH.exec(p.headRefName) : null;
    if (m) named.add(Number(m[1]));
  }
  const closedResearch = closed.filter(isResearch);
  const filed = new Set([...open.filter(isResearch), ...closedResearch].map((i) => i.number));
  const merged = new Set(closedResearch.filter((i) => named.has(i.number)).map((i) => i.number));
  const cap = closed.length >= CLOSED_LIMIT ? ` (last ${CLOSED_LIMIT} closed)` : "";
  return `Research: ${filed.size} filed, ${merged.size} merged${cap}`;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const args = process.argv.slice(2);
  const usage = "usage: research-count.mjs --github <issues.json> --github <closed.json> --github <prs-all.json>";
  if (args.length !== 6 || args.filter((_, i) => i % 2 === 0).some((a) => a !== "--github")) fail(usage);
  const open = readList(args[1], isIssue, "a number and labels");
  const closed = readList(args[3], isIssue, "a number and labels");
  const prs = readList(args[5], isPr, "a number, a headRefName and a mergedAt");
  console.log(researchCount(open, closed, prs));
}
