#!/usr/bin/env node
// #3102 slice 4: pools the review-verdict-present outcomes of several saved usage.mjs reports, one per worker run,
// into one measured period, beside an optional comparison period. It only reads the files it is given: no network,
// no logs, no other files.
//   node scripts/lean/sample-verdict.mjs <report.md> [<report.md>...] [--compare [<report.md>...]]
// Reports before --compare form the period; reports after it form the comparison period. Each file holds a usage
// section as `node scripts/lean/usage.mjs` writes it (docs/lean-core.md or --stdout output); compliance-window.mjs's
// parseRules reads it, unchanged. Only the review-verdict-present row counts: every other rule is excluded.
// Rate: held (verdict recorded) of (held + broke: verdict missing). Unknown observations stay beside the rate and
// never enter it. A report with no held or broken outcome adds no observations. A period with no observations, or
// with no reports at all, is open (rate null), never 0% or 100%; the change is null unless both periods are measured.
// The same file given twice is refused, so one run is never counted twice.
// Output: JSON with the rule name and aggregate counts only, never report text or file paths.
// Exit 0: the period is measured. Exit 1: the period is open. Exit 2: bad arguments or input.
// Example (run from the repo root, with two saved reports from two worker runs and no comparison yet):
//   node scripts/lean/usage.mjs --stdout logs/run-a > /tmp/a.md
//   node scripts/lean/usage.mjs --stdout logs/run-b > /tmp/b.md
//   node scripts/lean/sample-verdict.mjs /tmp/a.md /tmp/b.md --compare
//   # {"rule":"review-verdict-present",
//   #  "period":{"reports":2,"measuredReports":2,"held":3,"broke":1,"unknown":0,"measured":4,"rate":0.75,"status":"measured"},
//   #  "comparison":{"reports":0,"measuredReports":0,"held":0,"broke":0,"unknown":0,"measured":0,"rate":null,"status":"open"},
//   #  "change":null}   (printed with indentation)
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseRules } from "./compliance-window.mjs";

export const RULE = "review-verdict-present";
const USAGE = "usage: sample-verdict.mjs <report.md> [<report.md>...] [--compare [<report.md>...]]";

class InputError extends Error {}

const round4 = (n) => Math.round(n * 10000) / 10000;

/** One period's pooled review-verdict-present counts. `label` names the period in error messages. */
function poolPeriod(reports, label) {
  const total = { held: 0, broke: 0, unknown: 0 };
  let measuredReports = 0;
  reports.forEach((text, i) => {
    let rules;
    try {
      rules = parseRules(text, `${label} report ${i + 1}`);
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
    reports: reports.length,
    measuredReports,
    ...total,
    measured,
    rate: measured === 0 ? null : round4(total.held / measured),
    status: measured === 0 ? "open" : "measured",
  };
}

/** The pooled period and comparison for saved report texts. Throws InputError on bad input. */
export function poolVerdicts(period, comparison = []) {
  if (!Array.isArray(period) || period.length === 0) throw new InputError("no reports given for the period");
  if (!Array.isArray(comparison)) throw new InputError("the comparison period must be a list of reports");
  const p = poolPeriod(period, "period");
  const c = poolPeriod(comparison, "comparison");
  return {
    rule: RULE,
    period: p,
    comparison: c,
    change: p.rate === null || c.rate === null ? null : round4(p.rate - c.rate),
  };
}

/** Splits the arguments into period and comparison file lists. Throws InputError on bad arguments. */
function splitArgs(argv) {
  const at = argv.indexOf("--compare");
  const period = at === -1 ? argv : argv.slice(0, at);
  const comparison = at === -1 ? [] : argv.slice(at + 1);
  if (period.length === 0 || [...period, ...comparison].some((f) => f.startsWith("-"))) throw new InputError(USAGE);
  return { period, comparison };
}

function main(argv) {
  let files;
  try {
    files = splitArgs(argv);
  } catch {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const all = [...files.period, ...files.comparison];
    if (new Set(all.map((f) => realpathSync(f))).size !== all.length) {
      throw new InputError("the same report is given twice");
    }
    const read = (list) => list.map((f) => readFileSync(f, "utf8"));
    const result = poolVerdicts(read(files.period), read(files.comparison));
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return result.period.status === "measured" ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError) && error?.code !== "ENOENT") throw error;
    process.stderr.write(`sample-verdict: ${error.code === "ENOENT" ? "input file not found" : error.message}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
