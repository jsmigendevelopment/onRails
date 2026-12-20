#!/usr/bin/env node
// #3013 slice 3: turns the saved counts of scripts/lean/manual-coverage.mjs (its --json output) into the rule's two
// separate shares, per window: documented runs per supplied report, and passes per documented run with a known outcome
// (pass or fail). A run with an unknown outcome stays visible on its own and is in neither share's numerator, nor in the
// pass share's denominator. A bare claim is no documented run, as manual-coverage defines it.
// A window with no saved counts, an unmeasured window, a missing or non-count field, or counts that do not add up is
// reported as missing evidence by name, never as a share. It only reads the one file it is given: no network, no logs.
// The output holds counts only.
//   node scripts/lean/manual-proof.mjs [--json] --counts <manual-coverage.json>
// Exit 0: report written (check "complete" or the "missing evidence" lines). Exit 2: bad input.
// Worked example (run from the repo root):
//   printf '| Input | Expected | Actual | Result |\n|---|---|---|---|\n| 2 min | about 2 min | 0 min | fail |\n' > /tmp/fail.md
//   printf '| Input | Expected | Actual | Result |\n|---|---|---|---|\n| 5 min | about 5 min | 5 min | pass |\n' > /tmp/pass.md
//   echo 'Checked it by hand: the page loaded.' > /tmp/claim.md
//   node scripts/lean/manual-coverage.mjs --json --before /tmp/claim.md \
//     --after /tmp/fail.md --after /tmp/pass.md --after /tmp/claim.md > /tmp/manual.json
//   node scripts/lean/manual-proof.mjs --counts /tmp/manual.json
//   # before: documented runs 0 of 1 reports (0.00); passes n/a of 0 runs with a known outcome; unknown outcome 0
//   # after: documented runs 2 of 3 reports (0.67); passes 1 of 2 runs with a known outcome (0.50); unknown outcome 0
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = "usage: manual-proof.mjs [--json] --counts <manual-coverage.json>";
const WINDOWS = ["before", "after"];
// The fields manual-coverage.mjs countWindow() writes for a measured window.
const FIELDS = ["reports", "runs", "noRun", "pass", "fail", "unknown"];

const isCount = (v) => Number.isInteger(v) && v >= 0;
const share = (count, of) => (of === 0 ? null : count / of);

/** One window's proof from its saved counts: { complete: true, ... } or { complete: false, missing: [reasons] }. */
export function proveWindow(name, counts) {
  if (counts === undefined || counts === null) return { complete: false, missing: [`${name}: no saved counts`] };
  if (typeof counts !== "object" || Array.isArray(counts)) return { complete: false, missing: [`${name}: saved counts are not an object`] };
  if (counts.measured === false) return { complete: false, missing: [`${name}: unmeasured (no reports were supplied)`] };
  const absent = FIELDS.filter((f) => !isCount(counts[f]));
  if (counts.measured !== true) absent.unshift("measured");
  if (absent.length > 0) return { complete: false, missing: absent.map((f) => `${name}: ${f} is missing or not a count`) };
  const { reports, runs, noRun, pass, fail, unknown } = counts;
  const missing = [];
  if (runs + noRun !== reports) missing.push(`${name}: runs plus noRun does not equal reports`);
  if (pass + fail + unknown !== runs) missing.push(`${name}: pass plus fail plus unknown does not equal runs`);
  if (missing.length > 0) return { complete: false, missing };
  const known = pass + fail;
  return {
    complete: true,
    documented: { count: runs, of: reports, share: share(runs, reports) },
    passes: { count: pass, of: known, share: share(pass, known) },
    unknown,
    noRun,
  };
}

/** The proof for a saved manual-coverage result: { complete, before, after, missing }. */
export function prove(saved) {
  const source = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  const windows = Object.fromEntries(WINDOWS.map((w) => [w, proveWindow(w, source[w])]));
  const missing = WINDOWS.flatMap((w) => windows[w].missing ?? []);
  return { complete: missing.length === 0, ...windows, missing };
}

const fixed = (n) => (n === null ? "n/a" : n.toFixed(2));

/** Plain-text report: counts and shares only. */
export function format(result) {
  return `${WINDOWS.map((w) => {
    const p = result[w];
    if (!p.complete) return `${w}: missing evidence: ${p.missing.map((m) => m.slice(w.length + 2)).join("; ")}`;
    const d = p.documented;
    const s = p.passes;
    const passes = s.share === null ? `passes n/a of 0 runs with a known outcome` : `passes ${s.count} of ${s.of} runs with a known outcome (${fixed(s.share)})`;
    return `${w}: documented runs ${d.count} of ${d.of} reports (${fixed(d.share)}); ${passes}; unknown outcome ${p.unknown}`;
  }).join("\n")}\n`;
}

/** { json, counts } from argv, or null when it is malformed. */
function parseArgs(argv) {
  let json = false;
  let counts;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--json") { json = true; continue; }
    const file = argv[i + 1];
    if (a !== "--counts" || counts !== undefined || file === undefined || file.startsWith("-")) return null;
    counts = file;
    i += 1;
  }
  return counts === undefined ? null : { json, counts };
}

function main(argv) {
  const args = parseArgs(argv);
  if (!args) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  let saved;
  try {
    saved = JSON.parse(readFileSync(args.counts, "utf8"));
  } catch (error) {
    // The reason names the kind of failure, never a path or the file's text.
    if (error instanceof SyntaxError) {
      process.stderr.write("manual-proof: the saved counts are not JSON\n");
      return 2;
    }
    if (!["ENOENT", "EISDIR", "EACCES"].includes(error?.code)) throw error;
    process.stderr.write(`manual-proof: the saved counts could not be read (${error.code})\n`);
    return 2;
  }
  const result = prove(saved);
  process.stdout.write(args.json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
