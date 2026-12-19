#!/usr/bin/env node
// #3102 slice 5: combines decision-file citation evidence from separate checkouts into one measured sample. Each
// input is a saved `node scripts/lean/decision-citations.mjs --json` result, one per checkout; that reader runs
// unchanged with its defaults. This command only reads the files it is given: no network, no git, no other files.
//   node scripts/lean/sample-decisions.mjs <sample.json> [<sample.json>...]
// Rate: matching of (matching + missing) citations, overall and per window (before, after). Unknown citations (the
// record didn't hold the PR body) stay beside the rate and never enter it. A checkout whose sample has no matching or
// missing citation is unknown: it adds no observations and is not a measured checkout. A window no checkout measured
// stays unmeasured. When no checkout has an observation, the result is unmeasured (rate null) and the command exits
// 1: an empty sample is never a success.
// Output: JSON with the rule name and aggregate counts only, never ids, paths, PR text or file names.
// Exit 0: measured. Exit 1: unmeasured. Exit 2: bad arguments or input.
// Example (run from the repo root, with records exported in two separate checkouts):
//   (checkout A) node scripts/lean/decision-citations.mjs --json records.json > /tmp/a.json
//   (checkout B) node scripts/lean/decision-citations.mjs --json records.json > /tmp/b.json
//   node scripts/lean/sample-decisions.mjs /tmp/a.json /tmp/b.json
//   # {"rule":"pr-body-cites-decision","checkouts":2,"measuredCheckouts":2,"eligible":6,"matching":3,"missing":3,
//   #  "unknown":0,"measured":6,"rate":0.5,"status":"measured","windows":{...}}   (printed with indentation)
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { WINDOWS } from "./decision-citations.mjs";

export const RULE = "pr-body-cites-decision";
const USAGE = "usage: sample-decisions.mjs <sample.json> [<sample.json>...]";
const FIELDS = ["eligible", "matching", "missing", "unknown"];

class InputError extends Error {}

const round4 = (n) => Math.round(n * 10000) / 10000;
const isCount = (n) => Number.isInteger(n) && n >= 0;

// The reason names a sample number and a field at most, never values from the file.
function counts(value, where) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new InputError(`${where}: expected counts`);
  for (const f of FIELDS) if (!isCount(value[f])) throw new InputError(`${where}.${f}: expected a count`);
  return Object.fromEntries(FIELDS.map((f) => [f, value[f]]));
}

function check(sample, i) {
  const where = `sample ${i + 1}`;
  if (!sample || typeof sample !== "object" || Array.isArray(sample)) throw new InputError(`${where}: expected a decision-citations result`);
  const all = counts(sample, where);
  if (!sample.windows || typeof sample.windows !== "object") throw new InputError(`${where}.windows: expected an object`);
  const windows = {};
  for (const w of WINDOWS) {
    const v = sample.windows[w];
    windows[w] = v === "unmeasured" ? null : counts(v, `${where}.windows.${w}`);
  }
  return { all, windows };
}

const zero = () => ({ eligible: 0, matching: 0, missing: 0, unknown: 0 });
const observed = (c) => c.matching + c.missing;

function add(total, c) {
  for (const f of FIELDS) total[f] += c[f];
}

/** Rate fields for a total: status and rate stay unmeasured when nothing was observed. */
function finish(total, extra = {}) {
  const measured = observed(total);
  return {
    ...extra,
    ...total,
    measured,
    rate: measured === 0 ? null : round4(total.matching / measured),
    status: measured === 0 ? "unmeasured" : "measured",
  };
}

/** The combined citation sample for parsed decision-citations results. Throws InputError on bad input. */
export function combineDecisions(samples) {
  if (!Array.isArray(samples) || samples.length === 0) throw new InputError("no samples given");
  const all = zero();
  const windows = Object.fromEntries(WINDOWS.map((w) => [w, zero()]));
  let measuredCheckouts = 0;
  samples.map(check).forEach((s) => {
    // An unknown checkout keeps its unknown citations beside the rate but adds no eligible PRs to observed totals.
    if (observed(s.all) === 0) return void (all.unknown += s.all.unknown);
    measuredCheckouts += 1;
    add(all, s.all);
    for (const w of WINDOWS) if (s.windows[w] && observed(s.windows[w]) > 0) add(windows[w], s.windows[w]);
  });
  return {
    ...finish(all, { rule: RULE, checkouts: samples.length, measuredCheckouts }),
    windows: Object.fromEntries(WINDOWS.map((w) => [w, observed(windows[w]) === 0 ? "unmeasured" : finish(windows[w])])),
  };
}

function main(argv) {
  if (argv.length === 0 || argv.some((f) => f.startsWith("-"))) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const samples = argv.map((f, i) => {
      const text = readFileSync(f, "utf8");
      try {
        return JSON.parse(text);
      } catch {
        throw new InputError(`sample ${i + 1}: not valid JSON`);
      }
    });
    const result = combineDecisions(samples);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return result.status === "measured" ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError) && error?.code !== "ENOENT") throw error;
    process.stderr.write(`sample-decisions: ${error.code === "ENOENT" ? "input file not found" : error.message}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
