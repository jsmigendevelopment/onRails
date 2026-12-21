#!/usr/bin/env node
// #3626 slice 3: reads saved `installed-startup.mjs --json` results for one installed project across updates (an
// ordered list of revisions) and shows, per startup target, when the startup saving reached the installed project: the
// first revision where the reference checkout passes the M1 limit, the first measured revision where the installed
// project passes it, and the latest measured installed overage. Input order is history order; no git is consulted.
// A revision with no saved report, or a target its report lacks, is missing evidence. A target the report marks
// unavailable (the install or reference lacked its files) is left unmeasured. A count that isn't a whole number of bytes
// is malformed. None of these is ever read as a pass or a failure. Read-only: it reads the one file it is given (or
// stdin). No network, no git, no writes.
//   node scripts/lean/budget-history-installed.mjs [--json] [<history.json> | -]
// Input: [{ "revision": "<id>", "report": <installed-startup --json output, or null when none was saved> }, ...]
// Exit 0: every target measured at every revision. Exit 1: the report printed, but some evidence is missing,
// unavailable or malformed. Exit 2: bad arguments, or input that isn't such a list.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { EXPECTED, M1_LIMIT } from "./m1-remaining.mjs";

const USAGE = "usage: budget-history-installed.mjs [--json] [<history.json> | -]";

class InputError extends Error {}

const isBytes = (v) => Number.isInteger(v) && v >= 0;

/** The checked list of `{ revision, report }`, in input order. Throws InputError on a bad shape. */
function entries(history) {
  if (!Array.isArray(history)) throw new InputError("expected an ordered array of { revision, report }");
  const seen = new Set();
  return history.map((e, i) => {
    if (typeof e?.revision !== "string" || e.revision === "") throw new InputError(`[${i}].revision: expected a nonempty string`);
    if (seen.has(e.revision)) throw new InputError(`[${i}]: revision ${e.revision} is listed twice`);
    seen.add(e.revision);
    const report = e.report ?? null;
    if (report !== null && (typeof report !== "object" || !Array.isArray(report.rows))) {
      throw new InputError(`[${i}].report: expected installed-startup --json output with "rows", or null`);
    }
    return { revision: e.revision, report };
  });
}

/** One target at one revision: what the saved report can and cannot show. */
export function reading(revision, t, limit = M1_LIMIT) {
  const row = (status, referenceBytes, installedBytes, reason) => ({
    revision,
    status,
    referenceBytes,
    installedBytes,
    referencePasses: referenceBytes === null ? null : referenceBytes <= limit,
    installedPasses: installedBytes === null ? null : installedBytes <= limit,
    ...(reason ? { reason } : {}),
  });
  if (!t) return row("missing", null, null, "no saved measurement");
  if (t.status !== "measured") {
    const why = typeof t.reason === "string" && t.reason ? t.reason : "evidence absent";
    return row("unavailable", null, null, `install not measured (${why})`);
  }
  if (!isBytes(t.reference)) return row("malformed", null, null, `reference ${JSON.stringify(t.reference ?? null)} is not a whole number of bytes`);
  if (!isBytes(t.installed)) return row("malformed", null, null, `installed ${JSON.stringify(t.installed ?? null)} is not a whole number of bytes`);
  return row("measured", t.reference, t.installed);
}

/** Per target: every revision's reading, then where the reference first passed and where the install first did. */
export function history(input, limit = M1_LIMIT) {
  const list = entries(input);
  const extra = list.flatMap((e) => (e.report?.rows ?? []).map((t) => t?.target)).filter((n) => typeof n === "string" && !EXPECTED.includes(n));
  const names = [...EXPECTED, ...new Set(extra)];
  const targets = names.map((target) => {
    const rows = list.map((e) => reading(e.revision, e.report?.rows.find((t) => t?.target === target), limit));
    const at = (i) => (i === -1 ? null : rows[i].revision);
    const referenceFirst = rows.findIndex((r) => r.referencePasses === true);
    const installedFirst = rows.findIndex((r) => r.installedPasses === true);
    const latest = rows.findLast((r) => r.status === "measured") ?? null;
    const status = installedFirst !== -1 ? "received" : referenceFirst !== -1 ? "waiting" : latest ? "reference-over" : "unmeasured";
    return {
      target,
      status,
      referenceFirstPasses: at(referenceFirst),
      installedFirstPasses: at(installedFirst),
      latest: latest && { revision: latest.revision, referenceBytes: latest.referenceBytes, installedBytes: latest.installedBytes, installedOver: Math.max(0, latest.installedBytes - limit) },
      revisions: rows,
    };
  });
  const complete = targets.every((t) => t.revisions.every((r) => r.status === "measured"));
  return { limit, revisions: list.map((e) => e.revision), complete, targets };
}

/** The plain-text report: per target, the milestones, then one row per revision. */
export function format(result) {
  const cell = (v) => String(v ?? "?").padStart(9);
  const pass = (v) => (v === null ? "?" : v ? "pass" : "over");
  const lines = [`Startup saving into the installed project, per target (limit ${result.limit} B, docs/lean-core.md)`];
  for (const t of result.targets) {
    lines.push("", `${t.target}: ${t.status}`);
    lines.push(`  reference first passes: ${t.referenceFirstPasses ?? "none"}`);
    lines.push(`  installed first passes: ${t.installedFirstPasses ?? "none"}`);
    lines.push(t.latest
      ? `  latest measured: ${t.latest.revision}, installed ${t.latest.installedBytes} B, ${t.latest.installedOver} B over`
      : "  latest measured: none");
    lines.push(`  ${"reference".padStart(9)}  ${"installed".padStart(9)}  ${"ref".padEnd(4)}  ${"inst".padEnd(4)}  revision`);
    for (const r of t.revisions) {
      const note = r.status === "measured" ? "" : ` (${r.status}: ${r.reason})`;
      lines.push(`  ${cell(r.referenceBytes)}  ${cell(r.installedBytes)}  ${pass(r.referencePasses).padEnd(4)}  ${pass(r.installedPasses).padEnd(4)}  ${r.revision}${note}`);
    }
  }
  lines.push("", result.complete
    ? "Every target measured at every revision."
    : "Incomplete: missing, unavailable or malformed evidence is unmeasured, never a pass or a failure.");
  return `${lines.join("\n")}\n`;
}

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length > 1 || (files[0] && files[0] !== "-" && files[0].startsWith("-"))) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const input = readFileSync(files[0] && files[0] !== "-" ? files[0] : 0, "utf8");
    const result = history(JSON.parse(input));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return result.complete ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`budget-history-installed: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
