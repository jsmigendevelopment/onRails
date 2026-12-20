#!/usr/bin/env node
// #3057 slice 2 (for #2482): rule 6 ("stay inside the fence") read from saved GitHub REST exports instead of
// hand-copied records. Each merged pull request (`gh api repos/O/R/pulls/N`) is joined to its saved file list
// (`gh api repos/O/R/pulls/N/files`) by repository, number and head SHA, and to the issue snapshot saved at pickup
// (`gh api repos/O/R/issues/N`) through an explicit link in the input, never through the pull's own text. The issue's
// original Modules field and the file list for that exact head go to scope-days.mjs's scopeDays with the supplied cut
// and observation span. Offline: it reads the one file it is given; trust comes from this checkout (the origin's owner
// and the approved accounts, github-records.mjs's checkoutTrust), never from the input.
//   node scripts/lean/scope-export.mjs [--json] <input.json>
//   e.g. node scripts/lean/scope-export.mjs --json /tmp/rule6-export.json
// Input: { "cut": "<ISO UTC>", "observed": { "start": "<ISO UTC>", "end": "<ISO UTC>" },
//          "pulls": [ <REST pull: number, base.repo.full_name, head.sha, merged_at, user, ...> ],
//          "files": [ { "repository": "owner/name", "number": 12, "head": "<sha>", "files": [ { "filename": "path" } ] } ],
//          "issues": [ <REST issue snapshot saved at pickup: number, repository_url, user, body, ...> ],
//          "links": [ { "repository": "owner/name", "pull": 12, "issue": 34 } ] }
// "pulls", "issues" and each "files" list may also be `--paginate --slurp` pages (lists of lists).
// A pull is unavailable, and kept out of every count below it, when its author is not approved (untrusted), it has no
// merged_at (unmerged), or no file list was saved for its exact repository, number and head (unjoined).
// An available pull's pickup scope is unknown, so module-scope never counts it in or out, when no link names it
// (unlinked), its linked issue was not saved (unsaved), the issue's author is not approved (untrusted), trust.mjs can't
// verify the issue's text from its own edit data, as edit-data.mjs saves it (withheld), or the text has no Modules
// field (undeclared). Times use scope-days.mjs's half-open days around the cut; a day the observation span doesn't
// cover whole is unmeasured, never zero.
// Output holds counts only: no repositories, numbers, SHAs, paths or issue text. Exit 2: bad arguments or input.
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkoutTrust, trustedAuthor, trustedText } from "../../.agents/skills/ask/scripts/github-records.mjs";
import { modulesOf } from "../../.agents/skills/coordinate/scripts/overlap.mjs";
import { format as formatDays, scopeDays } from "./scope-days.mjs";

const USAGE = "usage: scope-export.mjs [--json] <input.json>";
const REASONS = ["untrusted", "unmerged", "unjoined"];
const SCOPES = ["declared", "unlinked", "unsaved", "untrusted", "withheld", "undeclared"];
// overlap.mjs's Modules line (it doesn't export the pattern): its value is passed on as written, and module-scope.mjs
// reads it back with overlap.mjs's own modulesOf.
const MODULES = /^\s*(?:[-*]\s+)?(?:\*\*)?modules(?: touched)?(?:\*\*)?\s*:\s*(?:\*\*)?(.*)$/i;
// A REST issue's repository_url: .../repos/<owner>/<name>
const REPOSITORY_URL = /\/repos\/([^/\s]+\/[^/\s]+)$/;

class InputError extends Error {}

// scope-days.mjs's UTC form, checked here so a refusal names this input's field.
const isUtc = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/.test(value);
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const slug = (value) => (typeof value === "string" && /^[^/\s]+\/[^/\s]+$/.test(value) ? value.toLowerCase() : null);
const isNumber = (value) => Number.isSafeInteger(value) && value > 0;
const isSha = (value) => typeof value === "string" && /^[0-9a-f]{7,64}$/i.test(value);
const headKey = (repository, number, head) => `${repository}#${number}@${head.toLowerCase()}`;
const numberKey = (repository, number) => `${repository}#${number}`;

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
    const key = headKey(repository, entry.number, entry.head);
    if (byKey.has(key)) throw new InputError(`${where}: a file list for this pull request and head is already supplied`);
    byKey.set(key, paths);
  });
  return byKey;
}

/** The saved issue snapshots by repository and number. A snapshot saved twice is refused. */
function issueSnapshots(entries) {
  const byKey = new Map();
  list(entries, "issues").forEach((issue, i) => {
    const where = `issues[${i}]`;
    if (!isObject(issue)) throw new InputError(`${where}: expected an object`);
    const m = typeof issue.repository_url === "string" ? REPOSITORY_URL.exec(issue.repository_url) : null;
    if (!m) throw new InputError(`${where}.repository_url: expected a REST repository URL`);
    if (!isNumber(issue.number)) throw new InputError(`${where}.number: expected an issue number`);
    const key = numberKey(m[1].toLowerCase(), issue.number);
    if (byKey.has(key)) throw new InputError(`${where}: a snapshot of this issue is already supplied`);
    byKey.set(key, issue);
  });
  return byKey;
}

/** The explicit pull-to-issue links by repository and pull number. A pull linked twice is refused. */
function pullLinks(entries) {
  const byKey = new Map();
  list(entries, "links").forEach((link, i) => {
    const where = `links[${i}]`;
    if (!isObject(link)) throw new InputError(`${where}: expected an object`);
    const repository = slug(link.repository);
    if (!repository) throw new InputError(`${where}.repository: expected owner/name`);
    if (!isNumber(link.pull)) throw new InputError(`${where}.pull: expected a pull request number`);
    if (!isNumber(link.issue)) throw new InputError(`${where}.issue: expected an issue number`);
    const key = numberKey(repository, link.pull);
    if (byKey.has(key)) throw new InputError(`${where}: this pull request is already linked`);
    byKey.set(key, numberKey(repository, link.issue));
  });
  return byKey;
}

/** The Modules field exactly as the issue wrote it, or null when its text declares none. */
function modulesField(body) {
  if (!modulesOf(body)) return null;
  for (const line of body.split(/\r?\n/)) {
    const m = MODULES.exec(line);
    if (m) return m[1];
  }
  return null;
}

/** One available pull's pickup scope: its kind and, when declared, the original Modules field. */
function pickupScope(repository, number, links, issues, trust) {
  const issueKey = links.get(numberKey(repository, number));
  if (!issueKey) return { kind: "unlinked", modules: null };
  const issue = issues.get(issueKey);
  if (!issue) return { kind: "unsaved", modules: null };
  if (!trustedAuthor(issue, trust)) return { kind: "untrusted", modules: null };
  if (typeof issue.body !== "string" || !trustedText(issue, trust)) return { kind: "withheld", modules: null };
  const modules = modulesField(issue.body);
  return modules === null ? { kind: "undeclared", modules: null } : { kind: "declared", modules };
}

/** Join saved pulls to their file lists and pickup issues and compare rule 6 by day. `trust` is { owner, accounts }. */
export function scopeExport(input, trust) {
  if (!isObject(input)) throw new InputError("input: expected { cut, observed, pulls, files, issues, links }");
  if (!isUtc(input.cut)) throw new InputError("cut: expected an ISO UTC time ending in Z");
  const files = fileLists(input.files);
  const issues = issueSnapshots(input.issues);
  const links = pullLinks(input.links);
  const pulls = list(input.pulls, "pulls");
  const unavailable = Object.fromEntries(REASONS.map((r) => [r, 0]));
  const scopes = Object.fromEntries(SCOPES.map((s) => [s, 0]));
  const changes = [];
  const seen = new Set();
  pulls.forEach((pull, i) => {
    if (!isObject(pull)) throw new InputError(`pulls[${i}]: expected an object`);
    const repository = slug(pull.base?.repo?.full_name);
    const key = repository && isNumber(pull.number) && isSha(pull.head?.sha) ? headKey(repository, pull.number, pull.head.sha) : null;
    if (key && seen.has(key)) throw new InputError(`pulls[${i}]: this pull request and head is already supplied`);
    if (key) seen.add(key);
    if (!trustedAuthor(pull, trust)) return void (unavailable.untrusted += 1);
    if (pull.merged_at === null || pull.merged_at === undefined) return void (unavailable.unmerged += 1);
    if (!key || !files.has(key)) return void (unavailable.unjoined += 1);
    if (!isUtc(pull.merged_at)) throw new InputError(`pulls[${i}].merged_at: expected an ISO UTC time ending in Z`);
    const scope = pickupScope(repository, pull.number, links, issues, trust);
    scopes[scope.kind] += 1;
    changes.push({ merged: pull.merged_at, modules: scope.modules, files: files.get(key) });
  });
  const days = scopeDays({ cut: input.cut, observed: input.observed, changes });
  const count = REASONS.reduce((sum, r) => sum + unavailable[r], 0);
  return { pulls: pulls.length, unavailable: { count, ...unavailable }, scopes, ...days };
}

/** Plain-text report: counts only. */
export function format(result) {
  const u = result.unavailable;
  const s = result.scopes;
  const head = [
    `saved pull requests: ${result.pulls}, ${result.pulls - u.count} joined to their files; ` +
      `${u.count} unavailable (${u.untrusted} untrusted, ${u.unmerged} unmerged, ${u.unjoined} with no file list for their head)`,
    `  pickup scope: ${s.declared} declared; unknown for ${s.unlinked} unlinked, ${s.unsaved} with no saved issue, ` +
      `${s.untrusted} untrusted, ${s.withheld} withheld, ${s.undeclared} with no Modules field`,
    "  (unavailable pull requests are kept out of every count below; unknown scope is never in or out)",
  ];
  return `${head.join("\n")}\n${formatDays(result)}`;
}

// scope-days.mjs, module-scope.mjs and release-days.mjs don't export their InputError classes, so theirs are
// recognised by class name.
const isInputError = (error) => error?.constructor?.name === "InputError" || error instanceof SyntaxError || error?.code === "ENOENT";

function main(argv) {
  const json = argv[0] === "--json";
  const args = json ? argv.slice(1) : argv;
  if (args.length !== 1 || args[0].startsWith("-")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    const result = scopeExport(JSON.parse(readFileSync(args[0], "utf8")), checkoutTrust());
    process.stdout.write(json ? `${JSON.stringify(result, null, 2)}\n` : format(result));
    return 0;
  } catch (error) {
    if (!isInputError(error)) throw error;
    // The reason names a field path, never the input's values.
    const reason = error instanceof SyntaxError ? "input is not valid JSON" : error.code === "ENOENT" ? "input file not found" : error.message;
    process.stderr.write(`scope-export: ${reason}\n`);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
