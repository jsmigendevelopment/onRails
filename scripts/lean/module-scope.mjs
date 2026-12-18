#!/usr/bin/env node
// #2563: AGENTS.md rule 6 ("stay inside the fence") measured from what changes did. Each change pairs the files its
// pull request touched with the Modules field of its issue, as a trusted account wrote it; a file inside none of the
// declared modules is out of scope. Offline: it reads one JSON file and nothing else (no network, no logs).
//   node scripts/lean/module-scope.mjs [--json] [--detail] <input.json>
// Input: { "changes": [change] } or { "windows": { "<name>": [change] | null } }, where a change is
//   { "pr": 12, "modules": "src/cart, src/api" | ["src/cart"] | null, "files": ["src/cart/item.ts"] | null }.
// A change with no modules (no write set) or no file list is unknown, never in or out of scope. A window that is null
// or missing is unmeasured. Output holds counts only; --detail adds each change's out-of-scope paths (synthetic input).
// Paths follow overlap.mjs: whole path segments, case-insensitive, so src/cart never covers src/cartoon. Its shared hot
// spots (changelog fragments, evidence records, lockfiles...) are expected beside any change and never count as out.
// Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HOT_SPOTS, modulesOf } from "../../.agents/skills/coordinate/scripts/overlap.mjs";

const USAGE = "usage: module-scope.mjs [--json] [--detail] <input.json>";

class InputError extends Error {}

/** overlap.mjs's convention: module `m` covers path `p` when `m`'s segments appear in order, whole, inside `p`'s. */
const covers = (m, p) => `/${p.toLowerCase()}/`.includes(`/${m.toLowerCase()}/`);
const hot = (path) => HOT_SPOTS.some(([pattern]) => pattern.test(path));
const clean = (name) => name.replace(/[`*]/g, "").replace(/^\.\//, "").replace(/\/+$/, "").trim();

/** The declared modules as a list, or null when there is no write set. A string is read as the Modules line's value. */
function writeSet(modules, where) {
  if (modules === null || modules === undefined) return null;
  if (typeof modules === "string") return modulesOf(`- **Modules:** ${modules}`);
  if (!Array.isArray(modules) || modules.some((m) => typeof m !== "string")) throw new InputError(`${where}.modules must be a string, a list of strings or null`);
  const names = modules.map(clean).filter(Boolean);
  return names.length ? names : null;
}

/** One change's verdict: "unknown", "in" or "out", with the out-of-scope files. */
export function scopeOf(change, where = "change") {
  if (!change || typeof change !== "object") throw new InputError(`${where} must be an object`);
  const modules = writeSet(change.modules, where);
  const { files } = change;
  if (files !== null && files !== undefined && (!Array.isArray(files) || files.some((f) => typeof f !== "string"))) {
    throw new InputError(`${where}.files must be a list of strings or null`);
  }
  if (!modules) return { verdict: "unknown", reason: "no write set", outside: [] };
  if (!files) return { verdict: "unknown", reason: "no file list", outside: [] };
  const outside = files.map(clean).filter((f) => f && !hot(f) && !modules.some((m) => covers(m, f)));
  return { verdict: outside.length ? "out" : "in", outside };
}

/** Counts for one list of changes; `detail` keeps each change's out-of-scope paths. */
export function measure(changes, where = "changes", detail = false) {
  if (!Array.isArray(changes)) throw new InputError(`${where} must be a list`);
  const counts = { changes: changes.length, in: 0, out: 0, unknown: 0, outsideFiles: 0 };
  const rows = [];
  changes.forEach((change, i) => {
    const r = scopeOf(change, `${where}[${i}]`);
    counts[r.verdict] += 1;
    counts.outsideFiles += r.outside.length;
    if (detail) rows.push({ pr: change.pr ?? null, verdict: r.verdict, ...(r.reason ? { reason: r.reason } : {}), outside: r.outside });
  });
  const known = counts.in + counts.out;
  return { ...counts, inRate: known ? counts.in / known : null, ...(detail ? { detail: rows } : {}) };
}

/** The report for a whole input: one set, or named windows where a missing one is unmeasured. */
export function moduleScope(input, { detail = false } = {}) {
  if (!input || typeof input !== "object") throw new InputError("input must be an object");
  if (input.windows === undefined) return { changes: measure(input.changes, "changes", detail) };
  if (!input.windows || typeof input.windows !== "object") throw new InputError("windows must be an object");
  const windows = {};
  for (const [name, changes] of Object.entries(input.windows)) {
    windows[name] = changes === null || changes === undefined ? { unmeasured: true } : measure(changes, `windows.${name}`, detail);
  }
  return { windows };
}

const pct = (rate) => (rate === null ? "no known changes" : `${Math.round(rate * 100)}% in scope`);
function line(name, m) {
  if (m.unmeasured) return `${name}: unmeasured (no data for this window)\n`;
  let text = `${name}: ${m.changes} changes, ${m.in} in scope, ${m.out} out of scope (${m.outsideFiles} files), ${m.unknown} unknown; ${pct(m.inRate)}\n`;
  for (const row of m.detail ?? []) {
    if (row.verdict === "out") text += `  #${row.pr}: ${row.outside.join(", ")}\n`;
    if (row.verdict === "unknown") text += `  #${row.pr}: unknown (${row.reason})\n`;
  }
  return text;
}

/** Plain-text report. */
export function format(report) {
  if (report.changes) return line("changes", report.changes);
  return Object.entries(report.windows).map(([name, m]) => line(name, m)).join("");
}

function main(argv) {
  const flags = new Set(argv.filter((a) => a.startsWith("-")));
  const files = argv.filter((a) => !a.startsWith("-"));
  if (files.length !== 1 || [...flags].some((f) => f !== "--json" && f !== "--detail")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const report = moduleScope(JSON.parse(readFileSync(files[0], "utf8")), { detail: flags.has("--detail") });
    process.stdout.write(flags.has("--json") ? `${JSON.stringify(report, null, 2)}\n` : format(report));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`module-scope: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
