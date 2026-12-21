#!/usr/bin/env node
// #3058 slice 5 (M1, for the stack-tanstack-start enforce row): were the two Vite rules active for a saved pack run?
// The pack enables local/vite-config-import-extensions and local/start-no-auto-code-splitting on vite.config.ts only
// (the files: ['vite.config.ts'] block in stacks/tanstack-start/eslint.config.js). One run is one saved print-config
// of vite.config.ts and that run's saved ESLint JSON. Per rule it counts the runs whose config enables the rule
// (active), and of those the runs with findings on vite.config.ts (flagged) and the clean runs. Offline: it reads only
// its input file as JSON, never imports, runs or evaluates a supplied vite.config.ts or ESLint config, never runs
// ESLint, and decides nothing (no gate, no rule change).
//   node scripts/lean/vite-coverage.mjs [--json] <input.json>
// Example: node scripts/lean/vite-coverage.mjs --json vite.json
// Save the evidence in the web app, once per run:
//   npx eslint --print-config vite.config.ts > run-1.config.json
//   npx eslint --format json vite.config.ts > run-1.lint.json
// Input: { "runs": [ { "config": <run-1.config.json>, "lint": <run-1.lint.json: [ { "filePath", "messages": [] } ]> } ] }
// A lint result belongs to the run when its filePath is "vite.config.ts" or ends with "/vite.config.ts".
// Missing evidence is never a pass: a run with no saved config (activity unknown), an active rule's run with no lint
// result (no "lint", or none for vite.config.ts) and a run ESLint could not parse (a fatal message) are "unavailable"
// and stay out of the measured denominator. A missing run has no clean result. A rule with nothing measured is
// unavailable, never clean. Disabled runs are counted apart and never as clean. Output holds counts only.
// Exit 0: every run measured. Exit 1: report printed, some evidence missing. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = "usage: vite-coverage.mjs [--json] <input.json>";
export const CONFIG_FILE = "vite.config.ts";
export const EXTENSIONS_RULE = "local/vite-config-import-extensions";
export const SPLITTING_RULE = "local/start-no-auto-code-splitting";
export const RULES = [EXTENSIONS_RULE, SPLITTING_RULE];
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

function parseConfig(config, where) {
  if (config === undefined || config === null) return null;
  if (!isObject(config) || (config.rules !== undefined && !isObject(config.rules))) {
    throw new InputError(`${where}: expected eslint --print-config output`);
  }
  const rules = config.rules ?? {};
  return Object.fromEntries(RULES.map((r) => [r, enabled(rules[r], `${where}.rules["${r}"]`)]));
}

/** The run's lint result for vite.config.ts, null when none, undefined when no lint was saved at all. */
function parseLint(lint, where) {
  if (lint === undefined || lint === null) return undefined;
  if (!Array.isArray(lint)) throw new InputError(`${where}: expected eslint --format json output`);
  const results = lint.map((r, i) => {
    if (!isObject(r) || typeof r.filePath !== "string" || !Array.isArray(r.messages)) {
      throw new InputError(`${where}[${i}]: expected { "filePath", "messages": [] }`);
    }
    r.messages.forEach((m, j) => {
      if (!isObject(m)) throw new InputError(`${where}[${i}].messages[${j}]: expected an object`);
    });
    return { filePath: normal(r.filePath), messages: r.messages };
  });
  const found = results.filter((r) => r.filePath === CONFIG_FILE || r.filePath.endsWith(`/${CONFIG_FILE}`));
  if (found.length > 1) throw new InputError(`${where}: more than one ${CONFIG_FILE} result`);
  return found[0] ?? null;
}

/** Per-rule counts across the supplied runs. Throws InputError on bad input. */
export function viteCoverage(input) {
  if (!isObject(input)) throw new InputError("input: expected an object");
  if (!Array.isArray(input.runs)) throw new InputError('input.runs: expected [ { "config", "lint" } ]');
  const rules = Object.fromEntries(
    RULES.map((r) => [r, { active: 0, disabled: 0, unknown: 0, measured: 0, flagged: 0, clean: 0, findings: 0, unavailable: 0 }]),
  );
  const missing = { config: 0, lint: 0, parse: 0 };
  input.runs.forEach((run, i) => {
    const where = `input.runs[${i}]`;
    if (!isObject(run)) throw new InputError(`${where}: expected an object`);
    const on = parseConfig(run.config, `${where}.config`);
    const result = parseLint(run.lint, `${where}.lint`);
    if (!on) {
      missing.config += 1;
      for (const r of RULES) {
        rules[r].unknown += 1;
        rules[r].unavailable += 1;
      }
      return;
    }
    const fatal = result ? result.messages.some((m) => m.fatal === true) : false;
    if (RULES.some((r) => on[r])) {
      if (!result) missing.lint += 1;
      else if (fatal) missing.parse += 1;
    }
    for (const r of RULES) {
      const c = rules[r];
      if (!on[r]) {
        c.disabled += 1;
        continue;
      }
      c.active += 1;
      if (!result || fatal) {
        c.unavailable += 1;
        continue;
      }
      c.measured += 1;
      const hits = result.messages.filter((m) => m.ruleId === r).length;
      c.findings += hits;
      if (hits > 0) c.flagged += 1;
      else c.clean += 1;
    }
  });
  for (const r of RULES) rules[r].status = rules[r].measured > 0 ? "measured" : "unavailable";
  const runs = input.runs.length;
  return {
    runs,
    missing,
    rules,
    measured: RULES.some((r) => rules[r].measured > 0),
    complete: runs > 0 && missing.config + missing.lint + missing.parse === 0,
  };
}

/** Plain-text report: counts only. */
export function formatCoverage(r) {
  const lines = [`vite rule coverage: ${r.runs} saved runs of ${CONFIG_FILE}`];
  for (const name of RULES) {
    const c = r.rules[name];
    lines.push(`  ${name}: ${c.status}`);
    lines.push(`    active in ${c.active} of ${r.runs} runs (measured ${c.measured}, unavailable ${c.unavailable}), disabled ${c.disabled}, config unknown ${c.unknown}`);
    lines.push(`    flagged runs ${c.flagged} (${c.findings} findings), clean ${c.clean}`);
  }
  const m = r.missing;
  lines.push(
    r.complete
      ? "  complete: every run has its config and lint result"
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
    const result = viteCoverage(JSON.parse(readFileSync(files[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : formatCoverage(result));
    return result.complete ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`vite-coverage: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
