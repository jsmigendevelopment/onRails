// #2567: the per-run check for the M1 "read issues through trust.mjs" rule, built on #2479's log counting.
//   node scripts/lean/worker-reads.mjs [--json | --cells] [--before <log path>] [--after <log path>]
// --cells (#3974 slice 1) prints the "Who to trust on GitHub" row's Before and After cells for docs/lean-core.md's
// Compliance table, in table order, from the same counts: verified lookups out of all issue lookups, summed across the
// window's runs (lookups are the unit, not runs). A window with no log path says which observation is missing.
// Each log file is one saved worker run; a folder is read whole, recursively. Only structured tool calls count (JSON
// transcript lines that #2479's callsInLine reads as shell calls): plain text, user messages and tool output never do.
// An issue lookup is verified when it goes through `trust.mjs --issue`, and unverified when it reads an issue or its
// comments directly (`gh issue view`, or a GET of repos/<o>/<r>/issues/<n>[/comments]). Writes, such as a label
// write, are not lookups. A window with no log path is reported as unmeasured. The output holds counts only: no
// commands, paths or bodies. Exit 2: bad arguments or a missing log path. Trust policy itself is unchanged.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { callsInLine } from "./usage.mjs";

const USAGE = "usage: worker-reads.mjs [--json | --cells] [--before <log path>] [--after <log path>]";
const ITEM = "Who to trust on GitHub: verified issue lookups";
const WINDOWS = ["before", "after"];
const SHELL_TOOLS = new Set(["Bash", "shell", "shell_command", "exec_command", "local_shell", "command_execution"]);
const VERIFIED = /\btrust\.mjs\b[^|;&]*--issue\b/;
const DIRECT_VIEW = /\bgh issue view\b/;
const DIRECT_API = /\bgh api\b[^|;&]*repos\/[^\s/]+\/[^\s/]+\/issues\/\d+(?:\/comments)?(?:[\s'"?]|$)/;
const WRITE = /(?:-X|--method)[\s=]*(?:POST|PATCH|PUT|DELETE)\b|\s-[fF]\s|\s--(?:raw-)?field[\s=]|\s--input[\s=]/;

/** "verified", "unverified" or undefined (not an issue lookup) for one shell command. */
export function lookupKind(command) {
  if (VERIFIED.test(command)) return "verified";
  if (DIRECT_VIEW.test(command) || (DIRECT_API.test(command) && !WRITE.test(command))) return "unverified";
  return undefined;
}

/** The shell commands in one log line, from structured (JSON) lines only. */
function structuredCommands(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return [];
  try { JSON.parse(trimmed); } catch { return []; }
  return callsInLine(trimmed).filter((c) => SHELL_TOOLS.has(c.tool) && typeof c.command === "string").map((c) => c.command);
}

/** Counts for one saved run's log text. */
export function runReads(text) {
  const run = { lookups: 0, verified: 0, unverified: 0 };
  for (const line of text.split(/\r?\n/)) {
    for (const command of structuredCommands(line)) {
      const kind = lookupKind(command);
      if (!kind) continue;
      run.lookups += 1;
      run[kind] += 1;
    }
  }
  return run;
}

function logFiles(path) {
  if (!existsSync(path)) throw new Error("a log path does not exist");
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).sort().flatMap((n) => logFiles(join(path, n)));
}

/** One window: its runs, in file order, and their totals; `unmeasured` when no log path was given. */
export function windowReads(path) {
  if (path === undefined) return { unmeasured: true };
  const runs = logFiles(resolve(path)).map((f) => runReads(readFileSync(f, "utf8")));
  const total = { lookups: 0, verified: 0, unverified: 0 };
  for (const r of runs) for (const k of Object.keys(total)) total[k] += r[k];
  return { unmeasured: false, runs, total };
}

function format(report) {
  const lines = ["Unverified issue reads per worker run (counts only)."];
  for (const name of WINDOWS) {
    const w = report[name];
    if (w.unmeasured) { lines.push(`${name}: unmeasured`); continue; }
    lines.push(`${name}: ${w.runs.length} runs, ${w.total.unverified} unverified of ${w.total.lookups} lookups`);
    w.runs.forEach((r, i) => lines.push(`  run ${i + 1}: ${r.unverified} unverified of ${r.lookups} lookups`));
  }
  return `${lines.join("\n")}\n`;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** The Compliance row's Before and After cells: verified lookups of all lookups across runs, or the missing observation. */
export function cells(report) {
  const cell = (name) => {
    const w = report[name];
    if (w.unmeasured) return "unmeasured: no saved worker-run log for the window";
    return `${w.total.verified} of ${plural(w.total.lookups, "verified lookup", "verified lookups")}, ${plural(w.runs.length, "run", "runs")}`;
  };
  return { item: ITEM, before: cell("before"), after: cell("after") };
}

/** The cells in table order. */
export function formatCells(c) {
  return `${["| Item | Before | After |", "|---|---|---|", `| ${c.item} | ${c.before} | ${c.after} |`].join("\n")}\n`;
}

function main(argv) {
  const paths = {};
  let mode = "";
  for (let i = 0; i < argv.length; i += 1) {
    const name = argv[i].startsWith("--") ? argv[i].slice(2) : "";
    if ((argv[i] === "--json" || argv[i] === "--cells") && !mode) mode = argv[i];
    else if (WINDOWS.includes(name) && argv[i + 1] && paths[name] === undefined) paths[name] = argv[++i];
    else throw new Error(USAGE);
  }
  if (!Object.keys(paths).length) throw new Error(USAGE);
  const report = Object.fromEntries(WINDOWS.map((n) => [n, windowReads(paths[n])]));
  const out = { "--json": () => `${JSON.stringify(report)}\n`, "--cells": () => formatCells(cells(report)) }[mode];
  process.stdout.write(out ? out() : format(report));
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try { main(process.argv.slice(2)); } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exitCode = 2;
  }
}
