#!/usr/bin/env node
// #2570 (M1): how many lane:risky changes carry a recorded pr-security verdict at their current full head. It only
// reads the one file it is given: no network, no logs, no other files. It reports coverage and decides nothing: no
// merge, label or policy change follows from it. Comment bodies are data: only their first line is matched, and no
// body text is ever printed.
//   node scripts/lean/specialist-coverage.mjs [--json | --cells] <metadata.json>
// Metadata: { "prs": [ { "number": 12, "head": "<40-hex sha>", "labels": ["lane:risky"], "window": "before",
//                        "comments": [ { "body": "Security review: approve @ <40-hex sha>\n..." } ] } ] }
// A change is risky when its labels hold lane:risky; every other change stays out of the denominator. A risky change
// is covered when one comment's first line is `Security review: approve @ <sha>` or `Security review: request changes
// @ <sha>` (pr-security's verdict line) with <sha> its full head. A verdict at another sha is stale and never counts.
// `window` is optional ("before" or "after"); a window with no risky change is reported unmeasured, never as zero.
// --cells (#3974) prints the pr-security row's Before and After cells for docs/lean-core.md's Compliance table, in
// table order: "<covered> of <risky> risky changes covered, <stale> stale" per window, or "unmeasured: no risky change"
// when the window holds none. Risky changes with no window stay out of the cells, on their own line.
// Output holds counts and PR numbers only. Exit 0: report printed. Exit 2: bad input.
// Example (run from the repo root):
//   echo '{"prs":[{"number":1,"head":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","labels":["lane:risky"],"comments":[]}]}' > /tmp/prs.json
//   node scripts/lean/specialist-coverage.mjs /tmp/prs.json   # risky 1, covered 0, stale 0, none 1
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = "usage: specialist-coverage.mjs [--json | --cells] <metadata.json>";
const ITEM = "pr-security";
const RISKY = "lane:risky";
const WINDOWS = ["before", "after"];
const SHA = /^[0-9a-f]{40}$/;
const VERDICT = /^Security review: (?:approve|request changes) @ ([0-9a-f]{40})\s*$/;

class InputError extends Error {}

/** The sha a comment's first line records a security verdict at, or null. */
function verdictSha(comment, where) {
  if (!comment || typeof comment !== "object" || typeof comment.body !== "string") throw new InputError(`${where}.body: expected a string`);
  const match = VERDICT.exec(comment.body.split("\n", 1)[0]);
  return match ? match[1] : null;
}

/** One PR record checked and reduced to { number, risky, window, status }. */
function readPr(pr, where) {
  if (!pr || typeof pr !== "object") throw new InputError(`${where}: expected an object`);
  if (!Number.isInteger(pr.number) || pr.number < 1) throw new InputError(`${where}.number: expected a PR number`);
  if (typeof pr.head !== "string" || !SHA.test(pr.head)) throw new InputError(`${where}.head: expected a full 40-hex lowercase sha`);
  if (!Array.isArray(pr.labels) || pr.labels.some((l) => typeof l !== "string")) throw new InputError(`${where}.labels: expected a list of strings`);
  if (pr.window !== undefined && !WINDOWS.includes(pr.window)) throw new InputError(`${where}.window: expected ${WINDOWS.join(" or ")}`);
  const comments = pr.comments ?? [];
  if (!Array.isArray(comments)) throw new InputError(`${where}.comments: expected a list`);
  const shas = comments.map((c, i) => verdictSha(c, `${where}.comments[${i}]`)).filter(Boolean);
  const status = shas.includes(pr.head) ? "covered" : shas.length > 0 ? "stale" : "none";
  return { number: pr.number, risky: pr.labels.includes(RISKY), window: pr.window ?? null, status };
}

/** Covered, stale and none counts over risky changes. */
function tally(prs) {
  const counts = { risky: prs.length, covered: 0, stale: 0, none: 0 };
  for (const pr of prs) counts[pr.status] += 1;
  return counts;
}

/** The coverage report for a parsed metadata object. Throws InputError on bad input. */
export function checkSpecialist(metadata) {
  if (!metadata || !Array.isArray(metadata.prs)) throw new InputError('metadata: expected { "prs": [] }');
  const seen = new Map();
  const prs = metadata.prs.map((pr, i) => {
    const read = readPr(pr, `metadata.prs[${i}]`);
    if (seen.has(read.number)) throw new InputError(`metadata.prs[${i}]: repeats metadata.prs[${seen.get(read.number)}]; supply each PR once`);
    seen.set(read.number, i);
    return read;
  });
  const risky = prs.filter((pr) => pr.risky);
  const windows = Object.fromEntries(WINDOWS.map((w) => {
    const inWindow = risky.filter((pr) => pr.window === w);
    return [w, inWindow.length === 0 ? "unmeasured" : tally(inWindow)];
  }));
  const numbers = (status) => risky.filter((pr) => pr.status === status).map((pr) => pr.number);
  return {
    counts: { changes: prs.length, notRisky: prs.length - risky.length, ...tally(risky) },
    windows,
    stale: numbers("stale"),
    none: numbers("none"),
  };
}

/** The Compliance row's Before and After cells. An unmeasured window names the observation it lacks. */
export function cells(result) {
  const cell = (w) => {
    const s = result.windows[w];
    return s === "unmeasured" ? "unmeasured: no risky change" : `${s.covered} of ${s.risky} risky changes covered, ${s.stale} stale`;
  };
  // Risky changes outside both windows: the total less each measured window's risky count.
  const inWindows = WINDOWS.reduce((n, w) => n + (result.windows[w] === "unmeasured" ? 0 : result.windows[w].risky), 0);
  return { item: ITEM, before: cell("before"), after: cell("after"), noWindow: result.counts.risky - inWindows };
}

/** The cells in table order, then the risky changes outside both windows. */
export function formatCells(c) {
  return `${c.item} | ${c.before} | ${c.after}\nrisky changes with no window, not in the cells: ${c.noWindow}\n`;
}

/** Plain-text report: counts and PR numbers only. */
export function format(result) {
  const c = result.counts;
  const lines = [`changes ${c.changes}, not risky ${c.notRisky}, risky ${c.risky}, covered ${c.covered}, stale ${c.stale}, none ${c.none}`];
  lines.push(`coverage: ${c.covered} of ${c.risky} risky changes have a security verdict at their current head`);
  for (const w of WINDOWS) {
    const s = result.windows[w];
    lines.push(s === "unmeasured" ? `${w}: unmeasured` : `${w}: risky ${s.risky}, covered ${s.covered}, stale ${s.stale}, none ${s.none}`);
  }
  if (result.stale.length) lines.push(`stale verdict only: #${result.stale.join(", #")}`);
  if (result.none.length) lines.push(`no verdict: #${result.none.join(", #")}`);
  return `${lines.join("\n")}\n`;
}

function main(argv) {
  const mode = ["--json", "--cells"].includes(argv[0]) ? argv[0] : null;
  const files = mode ? argv.slice(1) : argv;
  if (files.length !== 1 || files[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = checkSpecialist(JSON.parse(readFileSync(files[0], "utf8")));
    const out = { "--json": () => `${JSON.stringify(result, null, 2)}\n`, "--cells": () => formatCells(cells(result)) }[mode];
    process.stdout.write(out ? out() : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`specialist-coverage: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
