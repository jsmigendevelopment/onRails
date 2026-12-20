#!/usr/bin/env node
// #2966 (slice 1, for #2482): dependencies rule 2 ("verify the package is real before you install it") over the two
// days around a rule change. Each change supplies its saved package.json pair, before and after, the versions its
// lockfile resolved and the registry checks recorded for it. Only packages the change adds from the registry are
// eligible: a bump of a package already there, and a local link (workspace:, file:, link:, portal: or a path), are not.
// An addition is verified when a successful check names the same package and its resolved version, failed when only a
// negative check does, and unchecked when no check matches: absent evidence is never a success. release-days.mjs sets
// the half-open days around the cut, [cut - 24h, cut) and [cut, cut + 24h). It reads only its input file and never
// contacts a registry.
//   node scripts/lean/package-days.mjs [--json] <input.json>
//   e.g. node scripts/lean/package-days.mjs --json package-days.json
// Input: { "cut": "<ISO UTC>", "changes": [{ "at": "<ISO UTC>", "before": <package.json>, "after": <package.json>,
//   "resolved": { "<name>": "<version>" }, "checks": [{ "name": "<name>", "version": "<version>", "ok": true }] }] }.
// A change missing either manifest is unmeasured, never zero; a day with no changes, or none measured, reports its
// counts as unknown. Output holds counts and rates only: no package names, versions, times or input text.
// Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { releaseWindows } from "./release-days.mjs";

const USAGE = "usage: package-days.mjs [--json] <input.json>";
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;
const PERIODS = ["before", "after"];
const SECTIONS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
// Specifiers that never come from the registry: local workspace links and paths, then git, tarball and URL sources.
const LOCAL = /^(workspace:|file:|link:|portal:|\.{1,2}\/|\/|~\/)/;
const OTHER = /^(git\+|git:|github:|gitlab:|bitbucket:|gist:|https?:|[^@/:\s]+\/[^@/:\s]+(#.*)?$)/;

class InputError extends Error {}

const utc = (value) => (typeof value === "string" && UTC.test(value) ? Date.parse(value) : NaN);
const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** A manifest's dependencies as name -> specifier, the first section winning; undefined when it wasn't supplied. */
function dependenciesOf(manifest, field) {
  if (manifest === undefined || manifest === null) return undefined;
  if (!isObject(manifest)) throw new InputError(`${field}: expected a package.json object`);
  const deps = new Map();
  for (const section of SECTIONS) {
    const entries = manifest[section];
    if (entries === undefined) continue;
    if (!isObject(entries)) throw new InputError(`${field}.${section}: expected an object`);
    for (const [name, spec] of Object.entries(entries)) {
      if (typeof spec !== "string") throw new InputError(`${field}.${section}: expected string specifiers`);
      if (!deps.has(name)) deps.set(name, spec);
    }
  }
  return deps;
}

function resolvedOf(value, field) {
  if (value === undefined || value === null) return {};
  if (!isObject(value) || Object.values(value).some((v) => typeof v !== "string")) {
    throw new InputError(`${field}: expected { name: version }`);
  }
  return value;
}

function checksOf(value, field) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new InputError(`${field}: expected an array`);
  return value.map((check, i) => {
    const ok = isObject(check) && typeof check.name === "string" && typeof check.version === "string" && typeof check.ok === "boolean";
    if (!ok) throw new InputError(`${field}[${i}]: expected { name, version, ok }`);
    return check;
  });
}

/** One measured change: its new registry packages by outcome, and what was left out. */
function compare(before, after, resolved, checks) {
  const counts = { added: 0, verified: 0, failed: 0, unchecked: 0, bumped: 0, local: 0, nonRegistry: 0 };
  for (const [name, spec] of after) {
    if (before.has(name)) {
      if (before.get(name) !== spec) counts.bumped += 1;
      continue;
    }
    if (LOCAL.test(spec)) { counts.local += 1; continue; }
    if (OTHER.test(spec)) { counts.nonRegistry += 1; continue; }
    counts.added += 1;
    const version = Object.hasOwn(resolved, name) ? resolved[name] : undefined;
    const matching = version === undefined ? [] : checks.filter((c) => c.name === name && c.version === version);
    if (matching.some((c) => c.ok)) counts.verified += 1;
    else if (matching.length) counts.failed += 1;
    else counts.unchecked += 1;
  }
  return counts;
}

/** The day each change belongs to and its comparison. Throws InputError on bad input. */
function observations(input) {
  if (!isObject(input)) throw new InputError("input: expected { cut, changes }");
  const cut = utc(input.cut);
  if (Number.isNaN(cut)) throw new InputError("cut: expected an ISO UTC time ending in Z");
  if (!Array.isArray(input.changes)) throw new InputError("changes: expected an array");
  const { windows } = releaseWindows({ release: input.cut });
  return input.changes.map((change, i) => {
    const field = `changes[${i}]`;
    if (!isObject(change)) throw new InputError(`${field}: expected { at, before, after }`);
    const at = utc(change.at);
    if (Number.isNaN(at)) throw new InputError(`${field}.at: expected an ISO UTC time ending in Z`);
    const before = dependenciesOf(change.before, `${field}.before`);
    const after = dependenciesOf(change.after, `${field}.after`);
    const resolved = resolvedOf(change.resolved, `${field}.resolved`);
    const checks = checksOf(change.checks, `${field}.checks`);
    const period = PERIODS.find((p) => Date.parse(windows[p].start) <= at && at < Date.parse(windows[p].end));
    return { period, counts: before && after ? compare(before, after, resolved, checks) : undefined };
  });
}

const KEYS = ["added", "verified", "failed", "unchecked", "bumped", "local", "nonRegistry"];

/** Counts for one day. Counts are null (unknown) when no change in it was measured; the rate also when none added. */
function summarise(rows) {
  const measured = rows.filter((r) => r.counts).map((r) => r.counts);
  const changes = rows.length;
  const coverage = !changes ? "none" : !measured.length ? "unmeasured" : measured.length < changes ? "partial" : "complete";
  const totals = Object.fromEntries(KEYS.map((k) => [k, measured.length ? measured.reduce((n, c) => n + c[k], 0) : null]));
  return {
    changes,
    measured: measured.length,
    unmeasured: changes - measured.length,
    coverage,
    ...totals,
    verifiedRate: totals.added ? totals.verified / totals.added : null,
  };
}

/** Registry verification of new JavaScript packages on the day before the cut and the day from it. */
export function packageDays(input) {
  const rows = observations(input);
  const [before, after] = PERIODS.map((p) => summarise(rows.filter((r) => r.period === p)));
  const known = before.verifiedRate !== null && after.verifiedRate !== null;
  return {
    before,
    after,
    difference: {
      verifiedRate: known ? after.verifiedRate - before.verifiedRate : null,
      complete: before.coverage === "complete" && after.coverage === "complete",
    },
    outside: rows.filter((r) => !r.period).length,
  };
}

const pct = (rate) => (rate === null ? "unknown" : `${Math.round(rate * 1000) / 10}%`);

function formatPeriod(name, p) {
  if (p.coverage === "none") return [`${name}: changes 0, verified unknown (no changes)`];
  const coverage = `  coverage: ${p.coverage} (${p.unmeasured} of ${p.changes} changes unmeasured)`;
  if (p.coverage === "unmeasured") return [`${name}: changes ${p.changes}, verified unknown (no measured comparison)`, coverage];
  return [
    `${name}: changes ${p.changes}, measured ${p.measured}, new registry packages ${p.added}: verified ${p.verified}, failed ${p.failed}, unchecked ${p.unchecked} (verified ${pct(p.verifiedRate)})`,
    `  not eligible: bumped ${p.bumped}, local links ${p.local}, other sources ${p.nonRegistry}`,
    coverage,
  ];
}

/** Plain-text report: each day, the difference and the changes outside both days. Counts and rates only. */
export function format(result) {
  const d = result.difference;
  const difference = d.verifiedRate === null
    ? "unknown"
    : `${Math.round(d.verifiedRate * 1000) / 10} points${d.complete ? "" : " (incomplete coverage)"}`;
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
    const result = packageDays(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`package-days: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
