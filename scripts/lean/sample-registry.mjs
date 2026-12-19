#!/usr/bin/env node
// #3102 slice 3: combines the background-via-registry outcomes of several saved usage.mjs reports, one per worker
// group, into one measured rate. It only reads the files it is given: no network, no logs, no other files.
//   node scripts/lean/sample-registry.mjs <report.md> [<report.md>...]
// Each file holds a usage section as `node scripts/lean/usage.mjs` writes it (docs/lean-core.md or --stdout output);
// compliance-window.mjs's parseRules reads it, unchanged. Only the background-via-registry row counts: every other
// rule is excluded. Rate: held of (held + broke). Unknown observations stay beside the rate and never enter it. A
// report with no held or broken outcome for the rule adds no observations. When no report has one, the result is
// unmeasured (rate null) and the command exits 1: an empty sample is never a success.
// Output: JSON with the rule name and aggregate counts only, never report text or file paths.
// Exit 0: measured. Exit 1: unmeasured. Exit 2: bad arguments or input.
// Example (run from the repo root, with two saved reports from two worker groups):
//   node scripts/lean/usage.mjs --stdout logs/group-a > /tmp/a.md
//   node scripts/lean/usage.mjs --stdout logs/group-b > /tmp/b.md
//   node scripts/lean/sample-registry.mjs /tmp/a.md /tmp/b.md
//   # {"rule":"background-via-registry","reports":2,"measuredReports":2,"held":1,"broke":3,"unknown":2,
//   #  "measured":4,"rate":0.25,"status":"measured"}   (printed with indentation)
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseRules } from "./compliance-window.mjs";

export const RULE = "background-via-registry";
const USAGE = "usage: sample-registry.mjs <report.md> [<report.md>...]";

class InputError extends Error {}

const round4 = (n) => Math.round(n * 10000) / 10000;

/** The combined background-via-registry sample for saved report texts. Throws InputError on bad input. */
export function combineRegistry(reports) {
  if (!Array.isArray(reports) || reports.length === 0) throw new InputError("no reports given");
  const total = { held: 0, broke: 0, unknown: 0 };
  let measuredReports = 0;
  reports.forEach((text, i) => {
    let rules;
    try {
      rules = parseRules(text, `report ${i + 1}`);
    } catch (error) {
      // parseRules's reason names a report and a rule at most, never other text from the file.
      throw new InputError(error.message);
    }
    const c = rules.get(RULE) ?? { held: 0, broke: 0, unknown: 0 };
    total.held += c.held;
    total.broke += c.broke;
    total.unknown += c.unknown;
    if (c.held + c.broke > 0) measuredReports += 1;
  });
  const measured = total.held + total.broke;
  return {
    rule: RULE,
    reports: reports.length,
    measuredReports,
    ...total,
    measured,
    rate: measured === 0 ? null : round4(total.held / measured),
    status: measured === 0 ? "unmeasured" : "measured",
  };
}

function main(argv) {
  if (argv.length === 0 || argv.some((f) => f.startsWith("-"))) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = combineRegistry(argv.map((f) => readFileSync(f, "utf8")));
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return result.status === "measured" ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError) && error?.code !== "ENOENT") throw error;
    process.stderr.write(`sample-registry: ${error.code === "ENOENT" ? "input file not found" : error.message}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
