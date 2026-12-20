#!/usr/bin/env node
// #3013 slice 1 (for #2481, #2482): rule 4 ("record decisions, cite them") as a compact before/after comparison, read
// from saved decision-citations.mjs counts. The share is matching / (matching + missing): each changed decision file
// is one citation a PR should make. Unknown (the record holds no PR body) stays apart, never in the denominator, and
// PRs that changed no decision file are not counted at all. A missing window or count is named as missing evidence,
// never read as zero. It reads only its input file: no network, no logs, no other files. Fixture results
// demonstrate the calculation only; they cannot establish a live M1 pass.
//   node scripts/lean/citation-proof.mjs [--json] <counts.json>
//   node scripts/lean/citation-proof.mjs [--json] --example      (the worked example below, no file needed)
// Input: what `decision-citations.mjs --json` writes:
//   { "eligible": 4, "matching": 2, "missing": 1, "unknown": 1, "skipped": 1,
//     "windows": { "before": { "eligible": 3, "matching": 1, "missing": 1, "unknown": 1 }, "after": "unmeasured" } }
// Worked example: before holds one PR citing its changed decision, one citing another decision instead, one whose
// body the record doesn't hold, and one that changed no decision file; after holds one PR citing its decision. Output:
//   before: 1 of 2 citations matching (50%); 1 missing; 1 unknown, kept apart
//   after: 1 of 1 citations matching (100%); 0 missing; 0 unknown, kept apart
//   not counted: 1 PRs changed no decision file
//   difference (after - before): matching share +0.5
// Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { countCitations, WINDOWS } from "./decision-citations.mjs";

const USAGE = "usage: citation-proof.mjs [--json] <counts.json> | --example";
const COUNTS = ["eligible", "matching", "missing", "unknown"];

class InputError extends Error {}

/** The worked example's records, synthetic, counted by decision-citations.mjs itself. */
export const EXAMPLE = {
  records: [
    { window: "before", changed: ["docs/decisions/100-1.md"], body: "Records decision 100-1." },
    { window: "before", changed: ["docs/decisions/100-2.md"], body: "Records decision 100-9." },
    { window: "before", changed: ["docs/decisions/100-3.md"], body: null },
    { window: "before", changed: ["src/app.ts"], body: "No decision here." },
    { window: "after", changed: ["docs/decisions/200-1.md", "src/app.ts"], body: "See docs/decisions/200-1.md." },
  ],
};

const round3 = (n) => Math.round(n * 1000) / 1000;
const isCount = (v) => Number.isInteger(v) && v >= 0;

/** One window's comparison row, or its missing evidence. Throws InputError when saved counts contradict themselves. */
function windowRow(saved, where) {
  if (saved === undefined || saved === null) return { missingEvidence: [`${where}: no saved counts`] };
  if (saved === "unmeasured") return { missingEvidence: [`${where}: unmeasured`] };
  if (typeof saved !== "object" || Array.isArray(saved)) throw new InputError(`${where}: expected saved counts`);
  const absent = COUNTS.filter((k) => saved[k] === undefined || saved[k] === null).map((k) => `${where}.${k}: absent`);
  if (absent.length) return { missingEvidence: absent };
  for (const k of COUNTS) if (!isCount(saved[k])) throw new InputError(`${where}.${k}: expected a whole count`);
  if (saved.eligible === 0) return { missingEvidence: [`${where}: unmeasured`] };
  // Every eligible PR changed at least one decision file, so it owes at least one citation.
  if (saved.matching + saved.missing + saved.unknown < saved.eligible) throw new InputError(`${where}: fewer citations than eligible PRs`);
  const observed = saved.matching + saved.missing;
  return {
    prs: saved.eligible,
    matching: saved.matching,
    missing: saved.missing,
    observed,
    unknown: saved.unknown,
    share: observed ? saved.matching / observed : null,
  };
}

/** The rule 4 comparison from saved decision-citations counts. */
export function citationProof(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new InputError("input: expected saved counts");
  const saved = input.windows;
  if (saved !== undefined && (saved === null || typeof saved !== "object" || Array.isArray(saved))) throw new InputError("windows: expected an object");
  if (input.skipped !== undefined && input.skipped !== null && !isCount(input.skipped)) throw new InputError("skipped: expected a whole count");
  const windows = Object.fromEntries(WINDOWS.map((w) => [w, windowRow(saved?.[w], `windows.${w}`)]));
  const missingEvidence = WINDOWS.flatMap((w) => windows[w].missingEvidence ?? []);
  const shares = WINDOWS.map((w) => windows[w].share ?? null);
  const comparable = shares.every((s) => s !== null);
  return {
    rule: 4,
    unit: "citation",
    windows,
    notCounted: isCount(input.skipped) ? input.skipped : null,
    difference: { share: comparable ? round3(shares[1] - shares[0]) : null },
    missingEvidence,
  };
}

/** The worked example: decision-citations.mjs counts the synthetic records, then the comparison reads its counts. */
export function example() {
  return citationProof(JSON.parse(JSON.stringify(countCitations(EXAMPLE))));
}

const signed = (n) => (n > 0 ? `+${n}` : `${n}`);
function line(name, row) {
  if (row.missingEvidence) return `${name}: missing evidence (${row.missingEvidence.join("; ")})\n`;
  const share = row.share === null ? "no observed citations" : `${Math.round(row.share * 100)}%`;
  return `${name}: ${row.matching} of ${row.observed} citations matching (${share}); ${row.missing} missing; ${row.unknown} unknown, kept apart\n`;
}

/** Plain-text report: one line per window, the PRs not counted, then the difference or why there is none. */
export function format(result) {
  const diff = result.difference.share;
  let why = "not comparable (a window has no observed citations)";
  if (result.missingEvidence.length) why = `not comparable, missing evidence: ${result.missingEvidence.join("; ")}`;
  const skipped = result.notCounted === null ? "not counted: unknown (no skipped count saved)" : `not counted: ${result.notCounted} PRs changed no decision file`;
  return WINDOWS.map((w) => line(w, result.windows[w])).join("") + `${skipped}\n` +
    `difference (after - before): ${diff === null ? why : `matching share ${signed(diff)}`}\n`;
}

function main(argv) {
  const json = argv.includes("--json");
  const rest = argv.filter((a) => a !== "--json");
  const isExample = rest.length === 1 && rest[0] === "--example";
  if (rest.length !== 1 || (!isExample && rest[0].startsWith("-"))) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = isExample ? example() : citationProof(JSON.parse(readFileSync(rest[0], "utf8")));
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`citation-proof: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
