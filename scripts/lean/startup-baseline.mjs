#!/usr/bin/env node
// #2664 (for #2481 and #2482): one comparable pair of startup snapshots from two kit roots, a baseline and a candidate.
// The same context-size.mjs implementation measures both roots, so no checkout switch is needed and a change to the
// measurement can't make one side look smaller. context-delta.mjs then explains the difference per target and component.
//   node scripts/lean/startup-baseline.mjs [--json] --baseline <root> --candidate <root> [--baseline-id <rev>] [--candidate-id <rev>]
// Each id defaults to the root's git HEAD (read-only `git rev-parse`), or "unknown" outside a git checkout.
// Output holds the two kit ids, target names, component names and byte counts only: never root paths, sources or file
// text. The --json snapshots keep context-size --json's shape without "source", so context-delta.mjs reads them as is.
// Exit 0: a report. Exit 2: bad arguments (a missing or unreadable root, a malformed id).
import { execFileSync } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compare, format as formatDelta } from "./context-delta.mjs";
import { measureAll } from "./context-size.mjs";

const USAGE = "usage: startup-baseline.mjs [--json] --baseline <root> --candidate <root> [--baseline-id <rev>] [--candidate-id <rev>]";
const VALUE_FLAGS = ["--baseline", "--candidate", "--baseline-id", "--candidate-id"];
// A revision, tag or short label. Anything else could carry a path or a project name into the output.
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

class UsageError extends Error {}

/** The flags as { json, baseline, candidate, baselineId, candidateId }. Throws UsageError on anything else. */
export function parseArgs(argv) {
  const out = { json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--json") { out.json = true; continue; }
    if (!VALUE_FLAGS.includes(flag) || !argv[i + 1] || argv[i + 1].startsWith("--")) throw new UsageError(USAGE);
    out[flag.slice(2).replace(/-id$/, "Id")] = argv[i + 1];
    i += 1;
  }
  if (!out.baseline || !out.candidate) throw new UsageError(USAGE);
  return out;
}

/** The kit's git HEAD, or "unknown" when the root isn't a git checkout. */
function gitHead(root) {
  try {
    return execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "unknown"; // not a checkout, or git missing: the id is still printed, just not known
  }
}

function kitId(side, root, given) {
  const id = given ?? gitHead(root);
  if (!ID.test(id)) throw new UsageError(`startup-baseline: ${side} id must be a revision or short label`);
  return id;
}

/** A context-size report without "source", which can name files outside the kit. */
const counts = (report) => ({
  bytesPerToken: report.bytesPerToken,
  targets: report.targets.map(({ target, parts, bytes, tokens }) => ({
    target, parts: parts.map(({ part, bytes: b, tokens: t }) => ({ part, bytes: b, tokens: t })), bytes, tokens,
  })),
});

/** Both kits measured by the same implementation, and the difference between them. */
export function snapshotPair({ baseline, candidate, baselineId, candidateId }) {
  for (const [side, root] of [["baseline", baseline], ["candidate", candidate]]) {
    if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) throw new UsageError(`startup-baseline: ${side} root is not a folder`);
  }
  const before = counts(measureAll(baseline));
  const after = counts(measureAll(candidate));
  return {
    baseline: { id: kitId("baseline", baseline, baselineId), snapshot: before },
    candidate: { id: kitId("candidate", candidate, candidateId), snapshot: after },
    delta: compare(before, after),
  };
}

/** The plain-text report: the two kit ids, then context-delta's table. */
export function format(pair) {
  return `baseline  ${pair.baseline.id}\ncandidate ${pair.candidate.id}\n\n${formatDelta(pair.delta)}`;
}

function main(argv) {
  try {
    const args = parseArgs(argv);
    const pair = snapshotPair(args);
    process.stdout.write(args.json ? `${JSON.stringify(pair, null, 2)}\n` : format(pair));
    return 0;
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    process.stderr.write(`${error.message}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
