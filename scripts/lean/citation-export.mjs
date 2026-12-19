#!/usr/bin/env node
// #3057 slice 1 (for #2482): rule 4 citations read from saved GitHub REST exports instead of hand-copied records. Each
// merged pull request (`gh api repos/O/R/pulls/N`) is joined to its saved file list (`gh api repos/O/R/pulls/N/files`)
// by repository, number and head SHA, then citation-days.mjs's citationDays counts it on its merge day around the cut,
// using the pull's merged_at. Offline: it reads the one file it is given; trust comes from this checkout (the origin's
// owner and the approved accounts, github-records.mjs's checkoutTrust), never from the input.
//   node scripts/lean/citation-export.mjs [--json] <input.json>
//   e.g. node scripts/lean/citation-export.mjs --json /tmp/rule4-export.json
// Input: { "cut": "<ISO UTC>",
//          "pulls": [ <REST pull: number, base.repo.full_name, head.sha, merged_at, user, body, ...> ],
//          "files": [ { "repository": "owner/name", "number": 12, "head": "<sha>", "files": [ { "filename": "path" } ] } ] }
// "pulls" and each "files" list may also be `--paginate --slurp` pages (lists of lists).
// A pull is unavailable, and kept out of every count below it, when its author is not approved (untrusted), it has no
// merged_at (unmerged), or no file list was saved for its exact repository, number and head (unjoined). A joined pull's
// body counts only when trust.mjs verifies its text from the record's own edit data (as edit-data.mjs saves it);
// otherwise the body is withheld and its citations are unknown, never matching or missing.
// Output holds counts only: no repositories, numbers, SHAs, paths or body text. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkoutTrust, trustedAuthor, trustedText } from "../../.agents/skills/ask/scripts/github-records.mjs";
import { citationDays, format as formatDays } from "./citation-days.mjs";

const USAGE = "usage: citation-export.mjs [--json] <input.json>";
const REASONS = ["untrusted", "unmerged", "unjoined"];

class InputError extends Error {}

// citation-days.mjs's UTC form, checked here so a refusal names this input's field.
const isUtc = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/.test(value);
const isObject =(value) => value !== null && typeof value === "object" && !Array.isArray(value);
const slug = (value) => (typeof value === "string" && /^[^/\s]+\/[^/\s]+$/.test(value) ? value.toLowerCase() : null);
const isNumber = (value) => Number.isSafeInteger(value) && value > 0;
const isSha = (value) => typeof value === "string" && /^[0-9a-f]{7,64}$/i.test(value);
const keyOf = (repository, number, head) => `${repository}#${number}@${head.toLowerCase()}`;

function list(value, where) {
  if (!Array.isArray(value)) throw new InputError(`${where}: expected a list`);
  return value.flat();
}

/** The saved file lists by repository, number and head. A list saved twice for the same key is refused. */
function fileLists(entries) {
  const byKey = new Map();
  list(entries, "files").forEach((entry, i) => {
    const where = `files[${i}]`;
    if (!isObject(entry)) throw new InputError(`${where}: expected an object`);
    const repository = slug(entry.repository);
    if (!repository) throw new InputError(`${where}.repository: expected owner/name`);
    if (!isNumber(entry.number)) throw new InputError(`${where}.number: expected a pull request number`);
    if (!isSha(entry.head)) throw new InputError(`${where}.head: expected a commit SHA`);
    const paths = list(entry.files, `${where}.files`).map((file, j) => {
      if (!isObject(file) || typeof file.filename !== "string") throw new InputError(`${where}.files[${j}].filename: expected a path`);
      return file.filename;
    });
    const key = keyOf(repository, entry.number, entry.head);
    if (byKey.has(key)) throw new InputError(`${where}: a file list for this pull request and head is already supplied`);
    byKey.set(key, paths);
  });
  return byKey;
}

/** The join key of a saved pull, or null when the export lacks its repository, number or head. */
function pullKey(pull) {
  const repository = slug(pull.base?.repo?.full_name);
  return repository && isNumber(pull.number) && isSha(pull.head?.sha) ? keyOf(repository, pull.number, pull.head.sha) : null;
}

/** Join saved pulls to their file lists and count rule 4 citations by merge day. `trust` is { owner, accounts }. */
export function citationExport(input, trust) {
  if (!isObject(input)) throw new InputError("input: expected { cut, pulls, files }");
  if (!isUtc(input.cut)) throw new InputError("cut: expected an ISO UTC time ending in Z");
  const files = fileLists(input.files);
  const pulls = list(input.pulls, "pulls");
  const unavailable = Object.fromEntries(REASONS.map((r) => [r, 0]));
  const bodies = { verified: 0, withheld: 0 };
  const records = [];
  const seen = new Set();
  pulls.forEach((pull, i) => {
    if (!isObject(pull)) throw new InputError(`pulls[${i}]: expected an object`);
    const key = pullKey(pull);
    if (key && seen.has(key)) throw new InputError(`pulls[${i}]: this pull request and head is already supplied`);
    if (key) seen.add(key);
    if (!trustedAuthor(pull, trust)) return void (unavailable.untrusted += 1);
    if (pull.merged_at === null || pull.merged_at === undefined) return void (unavailable.unmerged += 1);
    if (!key || !files.has(key)) return void (unavailable.unjoined += 1);
    const verified = typeof pull.body === "string" && trustedText(pull, trust);
    bodies[verified ? "verified" : "withheld"] += 1;
    if (!isUtc(pull.merged_at)) throw new InputError(`pulls[${i}].merged_at: expected an ISO UTC time ending in Z`);
    records.push({ merged: pull.merged_at, changed: files.get(key), body: verified ? pull.body : null });
  });
  const days = citationDays({ cut: input.cut, records });
  const count = REASONS.reduce((sum, r) => sum + unavailable[r], 0);
  return { pulls: pulls.length, unavailable: { count, ...unavailable }, bodies, ...days };
}

/** Plain-text report: counts only. */
export function format(result) {
  const u = result.unavailable;
  const head = [
    `saved pull requests: ${result.pulls}, ${result.pulls - u.count} joined to their files; ` +
      `${u.count} unavailable (${u.untrusted} untrusted, ${u.unmerged} unmerged, ${u.unjoined} with no file list for their head)`,
    `  bodies: ${result.bodies.verified} verified, ${result.bodies.withheld} withheld (their citations count as unknown)`,
    "  (unavailable pull requests are kept out of every count below)",
  ];
  return `${head.join("\n")}\n${formatDays(result)}`;
}

function main(argv) {
  const json = argv[0] === "--json";
  const args = json ? argv.slice(1) : argv;
  if (args.length !== 1 || args[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = citationExport(JSON.parse(readFileSync(args[0], "utf8")), checkoutTrust());
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!(error instanceof InputError || error instanceof SyntaxError || error?.code === "ENOENT")) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`citation-export: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
