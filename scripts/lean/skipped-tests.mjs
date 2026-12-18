#!/usr/bin/env node
// #2565: measures rule 7 ("never weaken a test to make it pass") for tests that become skipped. It compares the same
// named tests in two Node test runs, before and after a change, so a skip that was already there is not counted again.
//   node scripts/lean/skipped-tests.mjs [--json] [--before <tap>] [--after <tap>]
// Each input is the output of `node --test --test-reporter=tap`. A test is named by its suite path ("group > test").
// A test that is gone from the after run is a deletion, counted apart from skips. A missing window (no flag, or no
// file) is reported as unmeasured. Output holds counts only: no test names, paths or file text. Exit 2: bad arguments
// or input that holds no TAP test lines.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = "usage: skipped-tests.mjs [--json] [--before <tap>] [--after <tap>]";
const SUBTEST = /^( *)# Subtest: (.*)$/;
const RESULT = /^( *)(?:not )?ok \d+(?: - (.*))?$/;
const DIRECTIVE = /(?<!\\) # (SKIP|TODO)\b.*$/i;
const INDENT = 4;

class InputError extends Error {}

const unescape = (name) => name.replace(/\\([\\#])/g, "$1").trim();

/** Every test in one TAP run, as a Map of suite path to "pass", "fail", "skip" or "todo". */
export function parseTap(text) {
  const tests = new Map();
  const stack = [];
  for (const line of text.split(/\r?\n/)) {
    const sub = SUBTEST.exec(line);
    if (sub) {
      stack.length = Math.floor(sub[1].length / INDENT);
      stack.push(unescape(sub[2]));
      continue;
    }
    const res = RESULT.exec(line);
    if (!res) continue;
    const depth = Math.floor(res[1].length / INDENT);
    const rest = res[2] ?? "";
    const directive = DIRECTIVE.exec(rest);
    const name = unescape(directive ? rest.slice(0, directive.index) : rest);
    const status = directive ? directive[1].toLowerCase() : line.trimStart().startsWith("not ") ? "fail" : "pass";
    const base = [...stack.slice(0, depth), name].join(" > ");
    let id = base;
    for (let n = 2; tests.has(id); n += 1) id = `${base} #${n}`;
    tests.set(id, status);
  }
  return tests;
}

/** Tests skipped after but not before, still skipped, deleted and added, by suite path. */
export function compareRuns(before, after) {
  const out = { compared: 0, newlySkipped: [], stillSkipped: [], removed: [], added: [] };
  for (const [id, was] of before) {
    if (!after.has(id)) { out.removed.push(id); continue; }
    out.compared += 1;
    const now = after.get(id);
    if (now === "skip" && was === "skip") out.stillSkipped.push(id);
    else if (now === "skip") out.newlySkipped.push(id);
  }
  for (const id of after.keys()) if (!before.has(id)) out.added.push(id);
  return out;
}

function readRun(path, which) {
  if (!path || !existsSync(path)) return undefined;
  const tests = parseTap(readFileSync(path, "utf8"));
  if (!tests.size) throw new InputError(`${which}: no TAP test lines (run node --test --test-reporter=tap)`);
  return tests;
}

/** The counts-only report for two windows; `unmeasured` when either is missing. */
export function measure(beforePath, afterPath) {
  const before = readRun(beforePath, "before");
  const after = readRun(afterPath, "after");
  const missing = [!before && "before", !after && "after"].filter(Boolean);
  if (missing.length) return { status: "unmeasured", missing };
  const r = compareRuns(before, after);
  return {
    status: "measured",
    compared: r.compared,
    newlySkipped: r.newlySkipped.length,
    stillSkipped: r.stillSkipped.length,
    removed: r.removed.length,
    added: r.added.length,
  };
}

function render(report) {
  if (report.status === "unmeasured") return `skipped tests: unmeasured (missing ${report.missing.join(" and ")} window)`;
  return [
    `skipped tests: ${report.compared} tests in both runs`,
    `  newly skipped: ${report.newlySkipped}`,
    `  already skipped: ${report.stillSkipped}`,
    `  deleted (not skips): ${report.removed}`,
    `  added: ${report.added}`,
  ].join("\n");
}

function main(argv) {
  const opts = { json: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") opts.json = true;
    else if ((argv[i] === "--before" || argv[i] === "--after") && argv[i + 1]) opts[argv[i].slice(2)] = argv[++i];
    else throw new InputError(USAGE);
  }
  const report = measure(opts.before, opts.after);
  process.stdout.write(`${opts.json ? JSON.stringify(report) : render(report)}\n`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try { main(process.argv.slice(2)); } catch (e) {
    if (!(e instanceof InputError)) throw e;
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 2;
  }
}
