#!/usr/bin/env node
// #3626 slice 2: reads saved `bundled-context.mjs --json` results for an ordered list of revisions and shows, per
// startup target, when a source saving reached the bundled kit: the first revision where the source fits the M1 limit
// while the bundle is still over it, then the first later revision where both fit. Input order is history order; no
// git is consulted. A revision with no saved report, or a target its report lacks, is missing evidence. A count that
// isn't a whole number of bytes is malformed. An incomplete comparison (a startup component absent from a tree) can
// still show the source fitting, but never the bundle: it cannot establish delivery. None of these is ever read as a
// pass or a failure. Read-only: it reads the one file it is given (or stdin). No network, no git, no writes.
//   node scripts/lean/budget-history-bundle.mjs [--json] [<history.json> | -]
// Input: [{ "revision": "<id>", "report": <bundled-context --json output, or null when none was saved> }, ...]
// Exit 0: every target measured completely at every revision. Exit 1: the report printed, but some evidence is
// missing, malformed or incomplete. Exit 2: bad arguments, or input that isn't such a list.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { EXPECTED, M1_LIMIT } from "./m1-remaining.mjs";

const USAGE = "usage: budget-history-bundle.mjs [--json] [<history.json> | -]";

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
    if (report !== null && (typeof report !== "object" || !Array.isArray(report.targets))) {
      throw new InputError(`[${i}].report: expected bundled-context --json output with "targets", or null`);
    }
    return { revision: e.revision, report };
  });
}

/** One target at one revision: what the saved report can and cannot show. */
export function reading(revision, t, limit = M1_LIMIT) {
  const row = (status, sourceBytes, bundleBytes, reason) => ({
    revision,
    status,
    sourceBytes,
    bundleBytes,
    sourceFits: sourceBytes === null ? null : sourceBytes <= limit,
    bundleFits: bundleBytes === null ? null : bundleBytes <= limit,
    ...(reason ? { reason } : {}),
  });
  if (!t) return row("missing", null, null, "no saved measurement");
  if (!isBytes(t.sourceBytes)) return row("malformed", null, null, `sourceBytes ${JSON.stringify(t.sourceBytes ?? null)} is not a whole number of bytes`);
  if (t.complete === true) {
    if (!isBytes(t.bundleBytes)) return row("malformed", null, null, `bundleBytes ${JSON.stringify(t.bundleBytes ?? null)} is not a whole number of bytes`);
    return row("measured", t.sourceBytes, t.bundleBytes);
  }
  // Incomplete: the bundle total leaves out an absent component, so it never counts. The source total counts only when
  // the report shows every source component present.
  const sourceWhole = Array.isArray(t.parts) && t.parts.length > 0 && t.parts.every((p) => Array.isArray(p?.missingFromSource) && p.missingFromSource.length === 0);
  return row("incomplete", sourceWhole ? t.sourceBytes : null, null, "a startup component is absent, so the bundle cannot establish delivery");
}

/** Per target: every revision's reading, then where the source saving first appeared and where the bundle caught up. */
export function history(input, limit = M1_LIMIT) {
  const list = entries(input);
  const extra = list.flatMap((e) => (e.report?.targets ?? []).map((t) => t?.target)).filter((n) => typeof n === "string" && !EXPECTED.includes(n));
  const names = [...EXPECTED, ...new Set(extra)];
  const targets = names.map((target) => {
    const rows = list.map((e) => reading(e.revision, e.report?.targets.find((t) => t?.target === target), limit));
    const at = (i) => (i === -1 ? null : rows[i].revision);
    const sourceFirst = rows.findIndex((r) => r.sourceFits === true);
    const behind = rows.findIndex((r) => r.sourceFits === true && r.bundleFits === false);
    const delivered = rows.findIndex((r, i) => i > behind && r.status === "measured" && r.sourceFits && r.bundleFits);
    const latest = rows.findLast((r) => r.status === "measured") ?? null;
    const status = delivered !== -1 ? "delivered" : sourceFirst !== -1 ? "waiting" : rows.some((r) => r.sourceFits === false) ? "source-over" : "unmeasured";
    return {
      target,
      status,
      sourceFirstFits: at(sourceFirst),
      bundleBehind: at(behind),
      delivered: at(delivered),
      latest: latest && { revision: latest.revision, sourceBytes: latest.sourceBytes, bundleBytes: latest.bundleBytes, bundleOver: Math.max(0, latest.bundleBytes - limit) },
      revisions: rows,
    };
  });
  const complete = targets.every((t) => t.revisions.every((r) => r.status === "measured"));
  return { limit, revisions: list.map((e) => e.revision), complete, targets };
}

/** The plain-text report: per target, the milestones, then one row per revision. */
export function format(result) {
  const cell = (v) => String(v ?? "?").padStart(8);
  const fit = (v) => (v === null ? "?" : v ? "fits" : "over");
  const lines = [`Source saving into the bundled kit, per target (limit ${result.limit} B, docs/lean-core.md)`];
  for (const t of result.targets) {
    lines.push("", `${t.target}: ${t.status}`);
    lines.push(`  source first fits:        ${t.sourceFirstFits ?? "none"}`);
    lines.push(`  source fits, bundle over: ${t.bundleBehind ?? "none"}`);
    lines.push(`  both fit (delivered):     ${t.delivered ?? "none"}`);
    if (t.latest) lines.push(`  latest measured: ${t.latest.revision}, bundle ${t.latest.bundleBytes} B, ${t.latest.bundleOver} B over`);
    lines.push(`  ${"source".padStart(8)}  ${"bundle".padStart(8)}  ${"source".padEnd(6)}  ${"bundle".padEnd(6)}  revision`);
    for (const r of t.revisions) {
      const note = r.status === "measured" ? "" : ` (${r.status}: ${r.reason})`;
      lines.push(`  ${cell(r.sourceBytes)}  ${cell(r.bundleBytes)}  ${fit(r.sourceFits).padEnd(6)}  ${fit(r.bundleFits).padEnd(6)}  ${r.revision}${note}`);
    }
  }
  lines.push("", result.complete
    ? "Every target measured completely at every revision."
    : "Incomplete: missing, malformed or incomplete evidence is unmeasured, never a pass or a failure.");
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
    process.stderr.write(`budget-history-bundle: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
