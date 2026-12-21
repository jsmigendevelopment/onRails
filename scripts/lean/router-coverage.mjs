#!/usr/bin/env node
// #3058 slice 2 (M1, docs/lean-core.md): which router default checks were switched on in the effective router
// configuration, and which of those had findings, from saved evidence only. The stack-tanstack-start pack enables
// local/router-pending-defaults, local/router-ssr-query and local/query-client-per-request on src/router.tsx. This
// reads that file's effective ESLint config (`eslint --print-config src/router.tsx`) and its entry in a saved
// `eslint --format json` run, then reports per check whether it was on or off and, for the checks that were on, the
// findings and whether it was clean. A check that was off is counted apart: never clean, and its findings are never
// credited. The router needs both pieces of evidence, and a lint result its rules actually ran on (no fatal parse
// error), to be measured. Without them the result is unavailable, with the reason, and no check enters the measured
// denominator: unavailable is never zero and never a pass. Offline: it reads only its input file, runs no ESLint and
// executes no supplied config.
//   node scripts/lean/router-coverage.mjs [--json] <input.json>
// Example: node scripts/lean/router-coverage.mjs --json router-evidence.json
// Save the evidence in the web app:
//   npx eslint --print-config src/router.tsx > router.config.json
//   npx eslint --format json src/router.tsx > lint.json
// Input: { "file": "src/router.tsx" (optional, the default), "config": <router.config.json, or null when not saved>,
//          "lint": <lint.json: [ { "filePath": "...", "messages": [ { "ruleId": "...", ... } ] } ]> }
// A lint result belongs to the router when its filePath is the file or ends with "/" + the file.
// Output holds counts only: no paths, names or messages. Exit 0: measured. Exit 1: report printed, the result is
// unavailable. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The three router default checks this measures, in report order. */
export const ROUTER_RULES = ["local/router-pending-defaults", "local/router-ssr-query", "local/query-client-per-request"];
export const ROUTER_FILE = "src/router.tsx";

const USAGE = "usage: router-coverage.mjs [--json] <input.json>";

class InputError extends Error {}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const slashes = (p) => p.replaceAll("\\", "/");

/** True when an ESLint rule setting (number, string or [severity, ...options]) switches the rule on. */
function enabled(setting) {
  const severity = Array.isArray(setting) ? setting[0] : setting;
  return severity === 1 || severity === 2 || severity === "warn" || severity === "error";
}

function readInput(input) {
  if (!isObject(input)) throw new InputError("input must be an object");
  const file = input.file ?? ROUTER_FILE;
  if (typeof file !== "string" || file === "") throw new InputError("file must be a path");
  const config = input.config ?? null;
  if (config !== null && !(isObject(config) && isObject(config.rules))) throw new InputError("config.rules must be an object");
  const lint = input.lint ?? null;
  if (lint !== null && !Array.isArray(lint)) throw new InputError("lint must be an array");
  const results = (lint ?? []).map((r, i) => {
    if (!isObject(r) || typeof r.filePath !== "string" || !Array.isArray(r.messages)) {
      throw new InputError(`lint[${i}] must have a filePath and messages`);
    }
    return { path: slashes(r.filePath), messages: r.messages };
  });
  return { file: slashes(file), rules: config?.rules ?? null, results };
}

/** Router check states and findings, or an unavailable result with its reason. Throws InputError on bad input. */
export function routerCoverage(input) {
  const { file, rules: settings, results } = readInput(input);
  const hits = results.filter((r) => r.path === file || r.path.endsWith(`/${file}`));
  if (hits.length > 1) throw new InputError("file matches more than one lint result");
  const result = hits[0] ?? null;
  const unpairedResults = results.length - hits.length;
  // A fatal message means ESLint could not parse the router, so no rule ran on it: not a clean result.
  const unavailable = !settings ? "noConfig" : !result ? "noResult" : result.messages.some((m) => m?.fatal === true) ? "notLinted" : null;
  const rules = ROUTER_RULES.map((rule) => {
    if (unavailable) return { rule, state: "unavailable", findings: null };
    if (!enabled(settings[rule])) return { rule, state: "disabled", findings: null };
    const findings = result.messages.filter((m) => m?.ruleId === rule).length;
    return { rule, state: findings > 0 ? "withFindings" : "clean", findings };
  });
  const count = (state) => rules.filter((r) => r.state === state).length;
  const withFindings = count("withFindings");
  const clean = count("clean");
  return {
    measured: !unavailable,
    unavailable,
    checks: ROUTER_RULES.length,
    enabled: withFindings + clean,
    disabled: count("disabled"),
    withFindings,
    clean,
    findings: rules.reduce((n, r) => n + (r.findings ?? 0), 0),
    unpairedResults,
    rules,
  };
}

const REASONS = {
  noConfig: "no saved router config",
  noResult: "no lint result for the router",
  notLinted: "the router was not linted (fatal parse error)",
};

/** Plain-text report: counts only. */
export function formatCoverage(r) {
  if (!r.measured) return `router coverage: unavailable (${REASONS[r.unavailable]}), ${r.checks} checks not measured\n`;
  const lines = [`router coverage: ${r.enabled} of ${r.checks} checks on (${r.withFindings} with findings, ${r.clean} clean), ${r.disabled} off`];
  for (const row of r.rules) {
    lines.push(row.state === "disabled" ? `  ${row.rule}: off` : `  ${row.rule}: on, ${row.findings} findings`);
  }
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
    const result = routerCoverage(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : formatCoverage(result));
    return result.measured ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`router-coverage: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
