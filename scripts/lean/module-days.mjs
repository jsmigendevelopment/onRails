#!/usr/bin/env node
// #2966 (slice 2, for #2482): registry verification of new Go modules over the two days around a rule change. Each
// change supplies its saved go.mod before and after, plus the module proxy results recorded for it. Only a direct
// requirement whose path was not required before, and that no local replacement points at a directory, is eligible:
// a retained module (even with a version bump), an indirect one and a local replacement never count. An eligible
// module is verified only by a supplied proxy result for its own path and version; a negative result is failed and
// no result is unknown, never success. release-days.mjs sets the half-open days around the cut, [cut - 24h, cut) and
// [cut, cut + 24h). It reads only its input file and never contacts a registry.
//   node scripts/lean/module-days.mjs [--json] <input.json>
//   e.g. node scripts/lean/module-days.mjs --json module-days.json
// Input: { "cut": "<ISO UTC>", "changes": [{ "at": "<ISO UTC>", "before": "<go.mod text>", "after": "<go.mod text>",
//   "proxy": [{ "path": "<module path>", "version": "<version>", "ok": true | false }] }] }.
// "before" is "" when the change created go.mod. A change missing either go.mod is unmeasured, never zero; a day with
// no changes, or none measured, reports its counts as unknown. A replacement with a module path (not a directory) is
// fetched from that path, so its proxy result is matched on the replacement's path and version. When several results
// name the same path and version, one success verifies it. Output holds counts and rates only: no module paths,
// versions, times or input text. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { releaseWindows } from "./release-days.mjs";

const USAGE = "usage: module-days.mjs [--json] <input.json>";
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;
const PERIODS = ["before", "after"];

class InputError extends Error {}

const utc = (value) => (typeof value === "string" && UTC.test(value) ? Date.parse(value) : NaN);
const unquote = (token) => token.replace(/^["`](.*)["`]$/, "$1");
const isDirectory = (path) => /^(\.{1,2}[\\/]|\/|[A-Za-z]:[\\/])/.test(path) || path === "." || path === "..";

/** The requirements and replacements of one go.mod text. */
export function parseGoMod(text) {
  const requires = new Map(); // path -> { version, indirect }
  const replaces = []; // { from, fromVersion, to, toVersion }
  let block = null;
  let module = false;
  for (const raw of text.split(/\r?\n/)) {
    const comment = raw.indexOf("//");
    const indirect = comment >= 0 && /^\s*indirect\b/.test(raw.slice(comment + 2));
    const line = (comment >= 0 ? raw.slice(0, comment) : raw).trim();
    if (!line) continue;
    if (block && line === ")") { block = null; continue; }
    let verb = block;
    let rest = line;
    if (!block) {
      const m = /^(\w+)\s*(.*)$/.exec(line);
      if (!m) continue;
      [, verb, rest] = m;
      if (verb === "module") { module = true; continue; }
      if (rest === "(") { block = verb; continue; }
    }
    const tokens = rest.split(/\s+/).filter(Boolean).map(unquote);
    if (verb === "require" && tokens.length >= 2) requires.set(tokens[0], { version: tokens[1], indirect });
    if (verb === "replace") {
      const arrow = tokens.indexOf("=>");
      if (arrow < 1) continue;
      replaces.push({ from: tokens[0], fromVersion: arrow > 1 ? tokens[1] : null, to: tokens[arrow + 1], toVersion: tokens[arrow + 2] ?? null });
    }
  }
  return { module, requires, replaces };
}

/** The replacement that applies to path@version: a versioned one beats a path-wide one, as in Go. */
function replacementFor(replaces, path, version) {
  return replaces.find((r) => r.from === path && r.fromVersion === version) ?? replaces.find((r) => r.from === path && !r.fromVersion);
}

/** The new direct registry modules of one change, as the path@version the proxy serves, and what was left out. */
export function newModules(before, after) {
  const eligible = [];
  let local = 0;
  let indirect = 0;
  for (const [path, req] of after.requires) {
    if (before.requires.has(path)) continue; // retained, version bumps included
    if (req.indirect) { indirect += 1; continue; }
    const replacement = replacementFor(after.replaces, path, req.version);
    if (replacement && isDirectory(replacement.to)) { local += 1; continue; }
    eligible.push(replacement ? { path: replacement.to, version: replacement.toVersion } : { path, version: req.version });
  }
  return { eligible, local, indirect };
}

function goModOf(value, field, { mayBeEmpty }) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new InputError(`${field}: expected go.mod text`);
  if (mayBeEmpty && value.trim() === "") return parseGoMod("");
  const parsed = parseGoMod(value);
  if (!parsed.module) throw new InputError(`${field}: no module directive (expected go.mod text)`);
  return parsed;
}

function proxyOf(value, field) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new InputError(`${field}: expected an array`);
  return value.map((r, j) => {
    const f = `${field}[${j}]`;
    if (!r || typeof r !== "object") throw new InputError(`${f}: expected { path, version, ok }`);
    if (typeof r.path !== "string" || !r.path) throw new InputError(`${f}.path: expected a module path`);
    if (typeof r.version !== "string" || !r.version) throw new InputError(`${f}.version: expected a version`);
    if (typeof r.ok !== "boolean") throw new InputError(`${f}.ok: expected true or false`);
    return r;
  });
}

/** One eligible module's outcome from the change's own proxy results. */
function outcome(module, proxy) {
  const results = proxy.filter((r) => r.path === module.path && r.version === module.version);
  if (results.some((r) => r.ok)) return "verified";
  return results.length ? "failed" : "unknown";
}

/** The day each change belongs to and its outcomes. Throws InputError on bad input. */
function observations(input) {
  if (!input || typeof input !== "object") throw new InputError("input: expected { cut, changes }");
  const cut = utc(input.cut);
  if (Number.isNaN(cut)) throw new InputError("cut: expected an ISO UTC time ending in Z");
  if (!Array.isArray(input.changes)) throw new InputError("changes: expected an array");
  const { windows } = releaseWindows({ release: input.cut });
  return input.changes.map((change, i) => {
    const field = `changes[${i}]`;
    if (!change || typeof change !== "object") throw new InputError(`${field}: expected { at, before, after, proxy }`);
    const at = utc(change.at);
    if (Number.isNaN(at)) throw new InputError(`${field}.at: expected an ISO UTC time ending in Z`);
    const before = goModOf(change.before, `${field}.before`, { mayBeEmpty: true });
    const after = goModOf(change.after, `${field}.after`, { mayBeEmpty: false });
    const proxy = proxyOf(change.proxy, `${field}.proxy`);
    const period = PERIODS.find((p) => Date.parse(windows[p].start) <= at && at < Date.parse(windows[p].end));
    if (!before || !after) return { period, measured: undefined };
    const found = newModules(before, after);
    return { period, measured: { ...found, outcomes: found.eligible.map((m) => outcome(m, proxy)) } };
  });
}

/** Counts for one day. Module counts are null (unknown) when no change in it was measured. */
function summarise(rows) {
  const measured = rows.filter((r) => r.measured).map((r) => r.measured);
  const changes = rows.length;
  const coverage = !changes ? "none" : !measured.length ? "unmeasured" : measured.length < changes ? "partial" : "complete";
  const sum = (pick) => (measured.length ? measured.reduce((n, m) => n + pick(m), 0) : null);
  const count = (kind) => sum((m) => m.outcomes.filter((o) => o === kind).length);
  const eligible = sum((m) => m.eligible.length);
  const verified = count("verified");
  return {
    changes,
    measured: measured.length,
    unmeasured: changes - measured.length,
    coverage,
    eligible,
    verified,
    failed: count("failed"),
    unknown: count("unknown"),
    excludedLocal: sum((m) => m.local),
    excludedIndirect: sum((m) => m.indirect),
    verifiedRate: eligible ? verified / eligible : null,
  };
}

/** Registry verification of new Go modules in the changes of the day before the cut and the day from it. */
export function moduleDays(input) {
  const rows = observations(input);
  const [before, after] = PERIODS.map((p) => summarise(rows.filter((r) => r.period === p)));
  const known = before.verifiedRate !== null && after.verifiedRate !== null;
  return {
    before,
    after,
    difference: {
      verifiedRate: known ? after.verifiedRate - before.verifiedRate : null,
      complete: before.coverage === "complete" && after.coverage === "complete" && !before.unknown && !after.unknown,
    },
    outside: rows.filter((r) => !r.period).length,
  };
}

const pct = (rate) => `${Math.round(rate * 1000) / 10}%`;

function formatPeriod(name, p) {
  if (p.coverage === "none") return [`${name}: changes 0, verification unknown (no changes)`];
  const coverage = `  coverage: ${p.coverage} (${p.unmeasured} of ${p.changes} changes unmeasured)`;
  if (p.coverage === "unmeasured") return [`${name}: changes ${p.changes}, verification unknown (no measured go.mod change)`, coverage];
  const rate = p.verifiedRate === null ? "rate unknown (no new modules)" : `rate ${pct(p.verifiedRate)}`;
  return [
    `${name}: changes ${p.changes}, measured ${p.measured}, new modules ${p.eligible}: verified ${p.verified}, failed ${p.failed}, no result ${p.unknown}, ${rate}`,
    `  excluded: local replacements ${p.excludedLocal}, indirect ${p.excludedIndirect}`,
    coverage,
  ];
}

/** Plain-text report: each day, the difference and the changes outside both days. Counts and rates only. */
export function format(result) {
  const d = result.difference;
  const points = d.verifiedRate === null ? null : Math.round(d.verifiedRate * 1000) / 10;
  const difference = points === null ? "unknown" : `${points} points${d.complete ? "" : " (incomplete coverage)"}`;
  return [
    ...formatPeriod("before", result.before),
    ...formatPeriod("after", result.after),
    `difference (after - before): verified rate ${difference}`,
    `outside both days: changes ${result.outside}`,
    "",
  ].join("\n");
}

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length !== 1 || files[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = moduleDays(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`module-days: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
