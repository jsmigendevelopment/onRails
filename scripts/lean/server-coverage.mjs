#!/usr/bin/env node
// #3058 slice 3 (M1, for the stack-tanstack-start enforce row): which server function checks ran on the changed files.
// For local/server-fn-validator-pass-through and local/api-route-any it counts, per rule, the changed files whose saved
// effective ESLint config enables the rule (eligible), and of those the files with findings and the clean files, from
// the saved ESLint JSON results. Offline: it reads only its input file, never runs ESLint or a config, and decides
// nothing (no gate, no rule change).
//   node scripts/lean/server-coverage.mjs [--json] <input.json>
// Example: node scripts/lean/server-coverage.mjs --json server.json
// Save the evidence in the web app, one print-config per changed file, then one lint run over the same files:
//   npx eslint --print-config <file> > <file>.config.json
//   npx eslint --format json <file>... > lint.json
// Input: { "files": [ { "path": "<changed file, relative to the app>", "config": <that file's print-config JSON> } ],
//          "lint": <lint.json: [ { "filePath": "...", "messages": [ { "ruleId": "...", ... } ] } ]> }
// A lint result belongs to a file when its filePath is the path or ends with "/" + the path.
// Missing evidence is never a pass: a file with no saved config (eligibility unknown), an enabled file with no lint
// result (no "lint" at all, or none for that file) and a file ESLint could not parse (a fatal message) are
// "unavailable" and stay out of the measured denominator. A rule with nothing measured is unavailable, never clean.
// Disabled files are counted apart and never as clean. Output holds counts only: no paths, names or messages.
// Exit 0: every changed file measured. Exit 1: report printed, some evidence missing. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = "usage: server-coverage.mjs [--json] <input.json>";
export const RULES = ["local/server-fn-validator-pass-through", "local/api-route-any"];
const SEVERITIES = new Map([[0, 0], [1, 1], [2, 2], ["off", 0], ["warn", 1], ["error", 2]]);

class InputError extends Error {}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const normal = (p) => p.replace(/\\/g, "/");

/** Whether a print-config entry turns the rule on. An absent entry is off. */
function enabled(entry, where) {
  if (entry === undefined) return false;
  const level = Array.isArray(entry) ? entry[0] : entry;
  if (!SEVERITIES.has(level)) throw new InputError(`${where}: expected a rule severity`);
  return SEVERITIES.get(level) > 0;
}

function parseFiles(input) {
  if (!Array.isArray(input.files)) throw new InputError('input.files: expected [ { "path", "config" } ]');
  const seen = new Set();
  return input.files.map((f, i) => {
    const where = `input.files[${i}]`;
    if (!isObject(f)) throw new InputError(`${where}: expected an object`);
    if (typeof f.path !== "string" || f.path.trim() === "") throw new InputError(`${where}.path: expected a file path`);
    const path = normal(f.path.trim()).replace(/^\.\//, "");
    if (seen.has(path)) throw new InputError(`${where}.path: repeated file`);
    seen.add(path);
    if (f.config === undefined || f.config === null) return { path, rules: null };
    if (!isObject(f.config) || (f.config.rules !== undefined && !isObject(f.config.rules))) {
      throw new InputError(`${where}.config: expected eslint --print-config output`);
    }
    const rules = f.config.rules ?? {};
    return { path, rules: Object.fromEntries(RULES.map((r) => [r, enabled(rules[r], `${where}.config.rules["${r}"]`)])) };
  });
}

function parseLint(input) {
  if (input.lint === undefined || input.lint === null) return null;
  if (!Array.isArray(input.lint)) throw new InputError("input.lint: expected eslint --format json output");
  return input.lint.map((r, i) => {
    const where = `input.lint[${i}]`;
    if (!isObject(r) || typeof r.filePath !== "string" || !Array.isArray(r.messages)) {
      throw new InputError(`${where}: expected { "filePath", "messages": [] }`);
    }
    r.messages.forEach((m, j) => {
      if (!isObject(m)) throw new InputError(`${where}.messages[${j}]: expected an object`);
    });
    return { filePath: normal(r.filePath), messages: r.messages };
  });
}

/** The lint result for one changed file, or null. Two matches are ambiguous input. */
function resultFor(lint, path, where) {
  const found = lint.filter((r) => r.filePath === path || r.filePath.endsWith(`/${path}`));
  if (found.length > 1) throw new InputError(`${where}.path: matches more than one lint result`);
  return found[0] ?? null;
}

/** Per-rule counts for one parsed input. Throws InputError on bad input. */
export function serverCoverage(input) {
  if (!isObject(input)) throw new InputError("input: expected an object");
  const files = parseFiles(input);
  const lint = parseLint(input);
  const rules = Object.fromEntries(
    RULES.map((r) => [r, { eligible: 0, disabled: 0, unknown: 0, measured: 0, withFindings: 0, clean: 0, findings: 0, unavailable: 0 }]),
  );
  const missing = { config: 0, lint: 0, parse: 0 };
  files.forEach((file, i) => {
    if (!file.rules) {
      missing.config += 1;
      for (const r of RULES) {
        rules[r].unknown += 1;
        rules[r].unavailable += 1;
      }
      return;
    }
    const result = lint ? resultFor(lint, file.path, `input.files[${i}]`) : null;
    const fatal = result ? result.messages.some((m) => m.fatal === true) : false;
    if (RULES.some((r) => file.rules[r])) {
      if (!result) missing.lint += 1;
      else if (fatal) missing.parse += 1;
    }
    for (const r of RULES) {
      const c = rules[r];
      if (!file.rules[r]) {
        c.disabled += 1;
        continue;
      }
      c.eligible += 1;
      if (!result || fatal) {
        c.unavailable += 1;
        continue;
      }
      c.measured += 1;
      const hits = result.messages.filter((m) => m.ruleId === r).length;
      c.findings += hits;
      if (hits > 0) c.withFindings += 1;
      else c.clean += 1;
    }
  });
  for (const r of RULES) rules[r].status = rules[r].measured > 0 ? "measured" : "unavailable";
  const unavailableFiles = missing.config + missing.lint + missing.parse;
  return {
    files: files.length,
    lintSupplied: lint !== null,
    missing,
    rules,
    measured: RULES.some((r) => rules[r].measured > 0),
    complete: files.length > 0 && unavailableFiles === 0,
  };
}

/** Plain-text report: counts only. */
export function formatCoverage(r) {
  const lines = [`server check coverage: ${r.files} changed files supplied${r.lintSupplied ? "" : ", no lint results"}`];
  for (const name of RULES) {
    const c = r.rules[name];
    lines.push(`  ${name}: ${c.status}`);
    lines.push(`    eligible ${c.eligible} (measured ${c.measured}, unavailable ${c.unavailable}), disabled ${c.disabled}, config unknown ${c.unknown}`);
    lines.push(`    with findings ${c.withFindings} (${c.findings} findings), clean ${c.clean}`);
  }
  const m = r.missing;
  lines.push(
    r.complete
      ? "  complete: every changed file has its config and lint result"
      : `  incomplete: missing config ${m.config}, missing lint result ${m.lint}, lint could not parse ${m.parse}`,
  );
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
    const result = serverCoverage(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : formatCoverage(result));
    return result.complete ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`server-coverage: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
