#!/usr/bin/env node
// #3058 slice 1 (M1, docs/lean-core.md): which route files had the two route checks switched on, and which of those
// had findings, from saved evidence only. For each route file it pairs the effective ESLint config
// (`eslint --print-config <file>`) with that file's entry in a saved `eslint --format json` run, then counts, per rule,
// the files where the rule was on (with findings / clean) and the files where it was off. A file needs both pieces of
// evidence, and a lint result its rules actually ran on (no fatal parse error), to be measured. Without them it is
// unavailable: counted by reason, and kept out of every per-rule count. No measured file means the result is
// unavailable, never zero. It reads only its input file, runs no ESLint and executes no supplied config.
//   node scripts/lean/route-coverage.mjs [--json] <input.json>
// Example: node scripts/lean/route-coverage.mjs --json route-evidence.json
// Input: { "configs": [ { "file": "src/routes/a.tsx", "config": <print-config JSON, or null when not saved> } ],
//          "results": [ ...the array `eslint --format json` printed... ] }
// A result pairs with a config when its filePath equals the config's file or ends with "/" + that file.
// Output holds counts only: no names, paths or messages. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The two route checks this measures, in report order. */
export const ROUTE_RULES = ["local/ssr-needs-pending-component", "local/params-need-parse"];

const USAGE = "usage: route-coverage.mjs [--json] <input.json>";

class InputError extends Error {}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const slashes = (p) => p.replaceAll("\\", "/");

/** True when an ESLint rule setting (number, string or [severity, ...options]) switches the rule on. */
function enabled(setting) {
  const severity = Array.isArray(setting) ? setting[0] : setting;
  return severity === 1 || severity === 2 || severity === "warn" || severity === "error";
}

function readConfigs(configs) {
  if (!Array.isArray(configs)) throw new InputError("configs must be an array");
  const seen = new Set();
  return configs.map((entry, i) => {
    if (!isObject(entry) || typeof entry.file !== "string" || entry.file === "") throw new InputError(`configs[${i}].file must be a path`);
    const file = slashes(entry.file);
    if (seen.has(file)) throw new InputError(`configs[${i}].file is repeated`);
    seen.add(file);
    const config = entry.config ?? null;
    if (config !== null && !(isObject(config) && isObject(config.rules))) throw new InputError(`configs[${i}].config.rules must be an object`);
    return { file, rules: config?.rules ?? null };
  });
}

function readResults(results) {
  if (!Array.isArray(results)) throw new InputError("results must be an array");
  return results.map((r, i) => {
    if (!isObject(r) || typeof r.filePath !== "string" || !Array.isArray(r.messages)) {
      throw new InputError(`results[${i}] must have a filePath and messages`);
    }
    return { path: slashes(r.filePath), messages: r.messages };
  });
}

/** The one lint result for a route file, or null. Two matches is an input error: the pairing would be a guess. */
function pair(file, results, i) {
  const hits = results.filter((r) => r.path === file || r.path.endsWith(`/${file}`));
  if (hits.length > 1) throw new InputError(`configs[${i}].file matches more than one lint result`);
  return hits[0] ?? null;
}

/** Counts of route files by rule state, plus the unavailable files by reason. Throws InputError on bad input. */
export function routeCoverage(input) {
  if (!isObject(input)) throw new InputError("input must be an object");
  const configs = readConfigs(input.configs);
  const results = readResults(input.results);
  const unavailable = { noConfig: 0, noResult: 0, notLinted: 0 };
  const rules = ROUTE_RULES.map((rule) => ({ rule, enabled: 0, withFindings: 0, clean: 0, disabled: 0 }));
  const paired = new Set();
  let measuredFiles = 0;
  configs.forEach(({ file, rules: settings }, i) => {
    const result = pair(file, results, i);
    if (result) paired.add(result);
    if (!settings) return void (unavailable.noConfig += 1);
    if (!result) return void (unavailable.noResult += 1);
    // A fatal message means ESLint could not parse the file, so no rule ran on it: not a clean result.
    if (result.messages.some((m) => m?.fatal === true)) return void (unavailable.notLinted += 1);
    measuredFiles += 1;
    for (const row of rules) {
      if (!enabled(settings[row.rule])) {
        row.disabled += 1;
        continue;
      }
      row.enabled += 1;
      if (result.messages.some((m) => m?.ruleId === row.rule)) row.withFindings += 1;
      else row.clean += 1;
    }
  });
  return {
    files: configs.length,
    measuredFiles,
    unavailableFiles: configs.length - measuredFiles,
    unavailable,
    unpairedResults: results.filter((r) => !paired.has(r)).length,
    measured: measuredFiles > 0,
    rules,
  };
}

/** Plain-text report: counts only. */
export function formatCoverage(r) {
  const missing = `  unavailable: ${r.unavailable.noConfig} without a config, ${r.unavailable.noResult} without a lint result, ` +
    `${r.unavailable.notLinted} not linted (fatal parse error)`;
  if (!r.measured) {
    return `route coverage: unavailable (${r.files} route files supplied, none with both a config and a lint result)\n${missing}\n`;
  }
  const lines = [`route coverage: ${r.files} route files supplied, ${r.measuredFiles} measured, ${r.unavailableFiles} unavailable`];
  for (const row of r.rules) {
    lines.push(`  ${row.rule}: on for ${row.enabled} (${row.withFindings} with findings, ${row.clean} clean), off for ${row.disabled}`);
  }
  lines.push(missing);
  return `${lines.join("\n")}\n`;
}

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length !== 1 || files[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = routeCoverage(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : formatCoverage(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`route-coverage: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
