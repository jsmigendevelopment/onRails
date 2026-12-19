#!/usr/bin/env node
// #3060 slice 5: checks the M1 target across a group of measured projects. Reads one saved `context-size.mjs --json`
// report per project (each run in that project's own root), passes each through m1-remaining.mjs's remaining(), and
// counts the projects within the 8,958 B limit on every target, over it on at least one, and incomplete.
// A project whose report is unreadable, not JSON, not context-size output, or missing a target (or with a malformed
// count) is incomplete: its evidence is absent, so it is marked unavailable and kept out of the measured denominator,
// never counted as within. The largest measured excess comes from complete projects only.
// Counts only: projects are named by their position on the command line ("project 1", ...), never by path or content.
// It only reads the files it is given: no network, no git, no writes.
//   node scripts/lean/installed-sample.mjs [--json] <context-size.json> [<context-size.json> ...]
// Input: each file is the unedited stdout of `node scripts/lean/context-size.mjs --json` for one project, e.g.
//   (cd <project root> && node <onRails checkout>/scripts/lean/context-size.mjs --json) > p1.json
//   node scripts/lean/installed-sample.mjs p1.json p2.json p3.json
// Exit 0: every project complete. Exit 1: the report printed, but a project is incomplete. Exit 2: bad arguments.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { M1_LIMIT, remaining } from "./m1-remaining.mjs";

const USAGE = "usage: installed-sample.mjs [--json] <context-size.json> [<context-size.json> ...]";

/** One project's verdict from its parsed report, or from `null` (no usable evidence) with a reason. */
export function classify(report, limit = M1_LIMIT, absent = "no report") {
  if (report == null) return { status: "unavailable", excess: null, over: [], reason: absent };
  let result;
  try {
    result = remaining(report, limit);
  } catch {
    return { status: "unavailable", excess: null, over: [], reason: "not context-size --json output" };
  }
  if (!result.complete) {
    const gaps = result.targets.filter((t) => t.status === "missing" || t.status === "malformed");
    return { status: "unavailable", excess: null, over: [], reason: gaps.map((t) => `${t.target} ${t.status}`).join(", ") };
  }
  const over = result.targets.filter((t) => t.status === "fail");
  const excess = Math.max(0, ...result.targets.map((t) => t.toCut));
  return { status: over.length ? "over" : "within", excess, over: over.map((t) => ({ target: t.target, toCut: t.toCut })) };
}

/** The group result: per-project rows (anonymous) and the counts. `reports` holds parsed reports, or null for absent ones. */
export function sample(reports, limit = M1_LIMIT, reasons = []) {
  const projects = reports.map((r, i) => ({ project: `project ${i + 1}`, ...classify(r, limit, reasons[i]) }));
  const count = (s) => projects.filter((p) => p.status === s).length;
  const within = count("within");
  const over = count("over");
  const measured = projects.filter((p) => p.status !== "unavailable");
  return {
    limit,
    projects: projects.length,
    measured: measured.length,
    within,
    over,
    incomplete: count("unavailable"),
    largestExcess: measured.length ? Math.max(...measured.map((p) => p.excess)) : null,
    rows: projects,
  };
}

/** The plain-text report: one line per project, then the counts. */
export function format(result) {
  const lines = [`M1 target across ${result.projects} projects (limit ${result.limit} B per target, docs/lean-core.md)`, ""];
  for (const p of result.rows) {
    const detail = p.status === "over"
      ? `over by ${p.excess} B (${p.over.map((t) => `${t.target} +${t.toCut} B`).join(", ")})`
      : p.status === "within" ? "within on every target" : `incomplete, unavailable (${p.reason})`;
    lines.push(`${p.project}: ${detail}`);
  }
  lines.push(
    "",
    `within: ${result.within}  over: ${result.over}  incomplete: ${result.incomplete}`,
    `measured: ${result.measured} of ${result.projects} (incomplete projects are left out of the measured count)`,
    `largest measured excess: ${result.largestExcess == null ? "none measured" : `${result.largestExcess} B`}`,
  );
  return `${lines.join("\n")}\n`;
}

/** Reads one file: the parsed report, or null and why it can't be used. */
function load(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    return [null, error?.code === "ENOENT" ? "input file not found" : "input file unreadable"];
  }
  try {
    return [JSON.parse(text), null];
  } catch {
    return [null, "input is not valid JSON"];
  }
}

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length === 0 || files.some((f) => f.startsWith("-"))) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const loaded = files.map(load);
  const result = sample(loaded.map(([r]) => r), M1_LIMIT, loaded.map(([, why]) => why));
  process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
  return result.incomplete ? 1 : 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
