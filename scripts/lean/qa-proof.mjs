#!/usr/bin/env node
// #3013 slice 4: turns the saved result of scripts/lean/qa-coverage.mjs (its --json output) into the rule's comparison:
// the change, from the before window to the after window, in notices with QA proof at their own revision divided by
// observed notices, with both sample sizes. Proof is exactly as qa-coverage defines it: a pass at the notice's full sha
// and no fail there. A pass and a fail on one revision ("QA flaky") stays without proof and is counted on its own as
// conflicting; a pass at an earlier head is no record at this revision.
// A window with no saved counts, an unmeasured window, a missing or non-count field, a missing notice list, or counts
// that do not add up is reported as missing evidence by name, never as a share, and then there is no change. It only
// reads the one file it is given: no network, no logs. The output holds counts only, never issue numbers or shas.
//   node scripts/lean/qa-proof.mjs [--json] --counts <qa-coverage.json>
// Exit 0: report written (check "complete" or the "missing evidence" lines). Exit 2: bad input.
// Worked example (run from the repo root; a = 40 a's, b = 40 b's, c = 40 c's):
//   a=$(printf 'a%.0s' $(seq 40)); b=$(printf 'b%.0s' $(seq 40)); c=$(printf 'c%.0s' $(seq 40))
//   printf '{"notices":[{"issue":1,"sha":"%s","window":"before"},{"issue":2,"sha":"%s","window":"after"},{"issue":3,"sha":"%s","window":"after"}]}' "$b" "$a" "$c" > /tmp/notices.json
//   printf '{"records":["QA: pass @ %s","QA: pass @ %s","QA: pass @ %s","QA: fail @ %s"]}' "$c" "$a" "$c" "$c" > /tmp/qa.json
//   # (notice 1 is at b but QA passed only at an earlier head; notice 3's head both passed and failed)
//   node scripts/lean/qa-coverage.mjs --json /tmp/notices.json /tmp/qa.json > /tmp/qa-coverage.json
//   node scripts/lean/qa-proof.mjs --counts /tmp/qa-coverage.json
//   # before: proven 0 of 1 notices (0.00); without proof 1 (no record 1, failed 0, conflicting 0)
//   # after: proven 1 of 2 notices (0.50); without proof 1 (no record 0, failed 0, conflicting 1)
//   # change: +0.50 (before 1 notices, after 2 notices)
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = "usage: qa-proof.mjs [--json] --counts <qa-coverage.json>";
const WINDOWS = ["before", "after"];
// The counts qa-coverage.mjs checkQa() writes per window, and the reasons it gives a notice without proof.
const FIELDS = ["notices", "withProof", "withoutProof"];
const REASONS = {
  "no QA record at this revision": "noRecord",
  "QA failed at this revision": "failed",
  "QA flaky at this revision": "conflicting",
};

const isCount = (v) => Number.isInteger(v) && v >= 0;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** How many entries of a saved notice list fall in each window, or a reason the list is not evidence. */
function tally(saved, field) {
  const entries = saved[field];
  if (!Array.isArray(entries)) return { missing: `${field} is missing or not a list` };
  const counts = Object.fromEntries(WINDOWS.map((w) => [w, { total: 0, noRecord: 0, failed: 0, conflicting: 0 }]));
  for (const [i, e] of entries.entries()) {
    if (!isObject(e) || !WINDOWS.includes(e.window)) return { missing: `${field}[${i}] has no known window` };
    if (field === "gaps" && !Object.hasOwn(REASONS, e.reason)) return { missing: `${field}[${i}] has no known reason` };
    counts[e.window].total += 1;
    if (field === "gaps") counts[e.window][REASONS[e.reason]] += 1;
  }
  return { counts };
}

/** One window's proof from its saved counts and lists: { complete: true, ... } or { complete: false, missing }. */
function proveWindow(name, counts, credited, gaps) {
  if (counts === undefined || counts === null) return { complete: false, missing: [`${name}: no saved counts`] };
  if (!isObject(counts)) return { complete: false, missing: [`${name}: saved counts are not an object`] };
  if (counts.measured === false) return { complete: false, missing: [`${name}: unmeasured (no notices were observed)`] };
  const absent = FIELDS.filter((f) => !isCount(counts[f]));
  if (counts.measured !== true) absent.unshift("measured");
  if (absent.length > 0) return { complete: false, missing: absent.map((f) => `${name}: ${f} is missing or not a count`) };
  const { notices, withProof, withoutProof } = counts;
  const missing = [];
  if (notices === 0) missing.push(`${name}: measured but no notices`);
  if (withProof + withoutProof !== notices) missing.push(`${name}: withProof plus withoutProof does not equal notices`);
  if (credited && credited.total !== withProof) missing.push(`${name}: credited notices do not equal withProof`);
  if (gaps && gaps.total !== withoutProof) missing.push(`${name}: notices without proof do not equal withoutProof`);
  if (missing.length > 0 || !credited || !gaps) return { complete: false, missing };
  return {
    complete: true,
    proven: withProof,
    observed: notices,
    share: withProof / notices,
    withoutProof: { total: withoutProof, noRecord: gaps.noRecord, failed: gaps.failed, conflicting: gaps.conflicting },
  };
}

/** The comparison for a saved qa-coverage result: { complete, before, after, change, missing }. */
export function prove(saved) {
  const source = isObject(saved) ? saved : {};
  const windows = isObject(source.windows) ? source.windows : {};
  const lists = ["credited", "gaps"].map((f) => tally(source, f));
  const listMissing = lists.filter((l) => l.missing).map((l) => `saved result: ${l.missing}`);
  const [credited, gaps] = lists.map((l) => l.counts);
  const result = Object.fromEntries(
    WINDOWS.map((w) => [w, proveWindow(w, windows[w], credited?.[w], gaps?.[w])]),
  );
  const missing = [...listMissing, ...WINDOWS.flatMap((w) => result[w].missing ?? [])];
  const complete = missing.length === 0;
  const change = complete
    ? { share: result.after.share - result.before.share, before: result.before.observed, after: result.after.observed }
    : null;
  return { complete, ...result, change, missing };
}

const fixed = (n) => n.toFixed(2);
const signed = (n) => `${n > 0 ? "+" : n < 0 ? "-" : ""}${fixed(Math.abs(n))}`;

/** Plain-text report: counts and shares only. */
export function format(result) {
  const lines = WINDOWS.map((w) => {
    const p = result[w];
    if (!p.complete) {
      const own = p.missing.map((m) => m.slice(w.length + 2));
      return `${w}: missing evidence: ${own.length > 0 ? own.join("; ") : "see saved result"}`;
    }
    const g = p.withoutProof;
    return `${w}: proven ${p.proven} of ${p.observed} notices (${fixed(p.share)}); without proof ${g.total} (no record ${g.noRecord}, failed ${g.failed}, conflicting ${g.conflicting})`;
  });
  for (const m of result.missing.filter((m) => m.startsWith("saved result: "))) lines.push(`missing evidence: ${m.slice(14)}`);
  const c = result.change;
  lines.push(c ? `change: ${signed(c.share)} (before ${c.before} notices, after ${c.after} notices)` : "change: not measured (missing evidence above)");
  return `${lines.join("\n")}\n`;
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
      process.stderr.write("qa-proof: the saved result is not JSON\n");
      return 2;
    }
    if (!["ENOENT", "EISDIR", "EACCES"].includes(error?.code)) throw error;
    process.stderr.write(`qa-proof: the saved result could not be read (${error.code})\n`);
    return 2;
  }
  const result = prove(saved);
  process.stdout.write(args.json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
