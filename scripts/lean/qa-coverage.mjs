#!/usr/bin/env node
// #2568: credits each recorded "ready to try" notice only when a QA record passed at that notice's own full revision.
// Offline: it reads the two files it is given, nothing else, and decides nothing (no merge, publishing or rule change).
//   node scripts/lean/qa-coverage.mjs [--json] <notices.json> <qa.json>
// Notices: { "notices": [ { "issue": 12, "sha": "<full 40-char sha>", "window": "before" | "after" } ] }
// QA:      { "records": [ "QA: pass @ <full sha>", "QA: fail @ <full sha>" ] }  (qa-result.mjs's first line, as posted)
// A notice has proof when some record passed at exactly its sha and none failed there: a pass and a fail on one head is
// flaky, never a pass (as in qa-result.mjs). A pass at an earlier head never proves a later one, and a short sha never
// matches. A window with no notices is "unmeasured", never 0%. Output holds counts, issue numbers and shas only.
// Exit 0: report printed. Exit 2: bad input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = "usage: qa-coverage.mjs [--json] <notices.json> <qa.json>";
const WINDOWS = ["before", "after"];
const SHA = /^[0-9a-f]{40}$/;
const QA_LINE = /^QA: (pass|fail) @ ([0-9a-f]{40})$/;

class InputError extends Error {}

function list(input, field, file) {
  if (!input || !Array.isArray(input[field])) throw new InputError(`${file}: expected { "${field}": [] }`);
  return input[field];
}

function parseNotices(input) {
  return list(input, "notices", "notices").map((n, i) => {
    const where = `notices.notices[${i}]`;
    if (!n || typeof n !== "object") throw new InputError(`${where}: expected an object`);
    if (!Number.isInteger(n.issue) || n.issue < 1) throw new InputError(`${where}.issue: expected an issue number`);
    if (typeof n.sha !== "string" || !SHA.test(n.sha)) throw new InputError(`${where}.sha: expected a full 40-character sha`);
    if (!WINDOWS.includes(n.window)) throw new InputError(`${where}.window: expected ${WINDOWS.join(" or ")}`);
    return { issue: n.issue, sha: n.sha, window: n.window };
  });
}

/** Results seen per sha: a Set of "pass" and "fail". */
function parseRecords(input) {
  const bySha = new Map();
  list(input, "records", "qa").forEach((line, i) => {
    const m = typeof line === "string" ? QA_LINE.exec(line.trim()) : null;
    if (!m) throw new InputError(`qa.records[${i}]: expected "QA: pass|fail @ <full sha>"`);
    if (!bySha.has(m[2])) bySha.set(m[2], new Set());
    bySha.get(m[2]).add(m[1]);
  });
  return bySha;
}

/** Why a notice lacks proof at its revision, or null when it has it. */
function gapReason(results) {
  if (!results) return "no QA record at this revision";
  if (results.has("fail")) return results.has("pass") ? "QA flaky at this revision" : "QA failed at this revision";
  return null;
}

/** The coverage report for parsed notices and QA objects. Throws InputError on bad input. */
export function checkQa(notices, qa) {
  const parsed = parseNotices(notices);
  const bySha = parseRecords(qa);
  const windows = Object.fromEntries(WINDOWS.map((w) => [w, { notices: 0, withProof: 0, withoutProof: 0 }]));
  const credited = [];
  const gaps = [];
  for (const n of parsed) {
    const reason = gapReason(bySha.get(n.sha));
    windows[n.window].notices += 1;
    if (reason) {
      windows[n.window].withoutProof += 1;
      gaps.push({ issue: n.issue, sha: n.sha, window: n.window, reason });
    } else {
      windows[n.window].withProof += 1;
      credited.push({ issue: n.issue, sha: n.sha, window: n.window });
    }
  }
  for (const w of WINDOWS) {
    const c = windows[w];
    c.measured = c.notices > 0;
    c.share = c.measured ? c.withProof / c.notices : null;
  }
  return { windows, credited, gaps };
}

/** Plain-text report: counts per window, then each notice without proof. */
export function format(result) {
  const lines = WINDOWS.map((w) => {
    const c = result.windows[w];
    if (!c.measured) return `${w}: unmeasured (no notices)`;
    return `${w}: notices ${c.notices}, with QA proof at their revision ${c.withProof}, without ${c.withoutProof} (${Math.round(c.share * 100)}%)`;
  });
  for (const g of result.gaps) lines.push(`no proof: #${g.issue} @ ${g.sha} (${g.window}): ${g.reason}`);
  return `${lines.join("\n")}\n`;
}

function main(argv) {
  const json = argv[0] === "--json";
  const files = json ? argv.slice(1) : argv;
  if (files.length !== 2 || files.some((f) => f.startsWith("-"))) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const [notices, qa] = files.map((f) => JSON.parse(readFileSync(f, "utf8")));
    const result = checkQa(notices, qa);
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError) && !(error instanceof SyntaxError) && error?.code !== "ENOENT") throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`qa-coverage: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
