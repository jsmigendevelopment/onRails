#!/usr/bin/env node
// Body records (#1691). Where GitHub refuses GraphQL with HTTP 403, REST can't say who edited an issue's or a pull
// request's body. So the repository owner's login vouches for the exact text instead: a comment on the same thread whose first line is
// `Body record for #<n>: sha256 <hex>`, the SHA-256 of the REST body's UTF-8 bytes. Only the owner's newest record counts,
// and only while #1597's REST proof shows it unedited. Every doubt leaves the text unproved, as it was before.
// No pattern runs over a comment or a body: the first line is cut at the first newline and compared as a string.
//   node body-record.mjs line <file> <n>   prints the record line for the text in <file>, and reads no network.
//   node body-record.mjs line --json <saved.json> <n> [--expect <file>]   the same for the exact `body` string of a saved
//     `gh api` response for #<n> (#1733). With --expect, only when that body is the text in <file> (comparable() below):
//     else exit 1 and nothing printed. Exit 2 when a file can't be read, isn't UTF-8 or JSON, or isn't #<n> with a string body.
//   node body-record.mjs missing <n> [<n> ...] --repo <owner>/<repo>   prints `Needs body records · #a, #b` for the threads
//     no owner record proves, or nothing when each one has one (#1943). Exit 0 either way; exit 2 on a usage or API error.
// trust.mjs imports this file too. Each side uses the other's exports only inside functions, so the cycle is safe.
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { authorTrust, isLogin } from "./trust.mjs";
import { editRoute, fetchEdits, ghApi, targetRepo } from "./trust-live.mjs";

const PAGE = 100;
const MAX_PAGES = 30;
const MAX_RECORD_BYTES = 64 * 1024;
const HEX = "0123456789abcdef";
// fetchEdits names this route when GitHub itself refused GraphQL, never for a rate limit, a 5xx or a missing gh.
const REFUSED = "GraphQL refused with HTTP 403";

const isObject = (item) => item !== null && typeof item === "object" && !Array.isArray(item);

/** The record line for thread n and a hash. */
export const recordLine = (n, hex) => `Body record for #${n}: sha256 ${hex}`;

/** The SHA-256 of text (a string as UTF-8, or bytes), as lowercase hex. */
export const bodyHash = (text) => createHash("sha256").update(text).digest("hex");

/** True when the last edit check found GraphQL refused with HTTP 403: the only route that reads body records. */
export const graphqlRefused = () => editRoute().startsWith(REFUSED);

/**
 * True when GitHub refuses GraphQL for this item in repo ("owner/name" on the gh host). It asks about the item itself, so
 * the answer holds where an earlier check had no trusted author and asked nothing. No approved login is read.
 */
export function refusedFor(item, repo) {
  const host = (process.env.GH_HOST || "github.com").toLowerCase();
  fetchEdits(host, new Map([[String(item?.node_id), undefined]]), { host, slug: repo });
  return graphqlRefused();
}

/**
 * The fix to print where text can't be verified on the 403 route, else "". repo ("owner/name") fills in the save command;
 * without it the placeholder stays. The issues route serves a pull request's description too, and GitHub's own copy is
 * the one to hash: it may add a blank line above `---` and drop the final newline.
 */
export function recordHint(n, repo = "<owner>/<repo>") {
  if (!graphqlRefused()) return "";
  return `GraphQL is refused here, and no body record matches. If this session wrote the text: save the live text with \`gh api repos/${repo}/issues/${n} --template '{{.body}}' > <live.md>\`, check that it is the text you sent (GitHub may add a blank line above \`---\` and drop the final newline), then post the first line \`node .agents/skills/ask/scripts/body-record.mjs line <live.md> ${n}\` prints, as a comment on #${n}, under the repository owner's login. If it didn't, post nothing: a session where GraphQL answers checks the text with \`trust.mjs\` first (#1733).`;
}

/** The hash a comment's first line records for thread n, or null when it is no record. */
export function recordedHash(body, n) {
  // String length never exceeds UTF-8 length, so the cheap test runs first.
  if (typeof body !== "string" || body.length > MAX_RECORD_BYTES || Buffer.byteLength(body, "utf8") > MAX_RECORD_BYTES) return null;
  const end = body.indexOf("\n");
  const line = end < 0 ? body : body.slice(0, end);
  const prefix = recordLine(n, "");
  if (line.length !== prefix.length + 64 || !line.startsWith(prefix)) return null;
  const hex = line.slice(prefix.length);
  return [...hex].every((c) => HEX.includes(c)) ? hex : null;
}

// Every comment on the thread, oldest first. A failed page, or a 31st page that isn't empty, throws.
function threadComments(repo, n) {
  const all = [];
  for (let page = 1; page <= MAX_PAGES + 1; page += 1) {
    const list = JSON.parse(ghApi(repo.host, [`repos/${repo.slug}/issues/${n}/comments?per_page=${PAGE}&page=${page}`]));
    if (!Array.isArray(list)) throw new Error("invalid comment page");
    if (page > MAX_PAGES && list.length) throw new Error("more comments than one check reads");
    all.push(...list);
    if (list.length < PAGE) return all;
  }
  return all;
}

// The item's own REST URL names this repository and number, so no other thread's comments vouch for it.
function sameThread(item, { slug }, n) {
  const url = typeof item.url === "string" ? item.url.toLowerCase() : "";
  return [`/repos/${slug.toLowerCase()}/issues/${n}`, `/repos/${slug.toLowerCase()}/pulls/${n}`].some((tail) => url.endsWith(tail));
}

/** The ID of the repository owner's newest record on the item's thread when it is never edited and carries the hash of its live body, else null. */
export function bodyRecordId(item, trust, repo) {
  try {
    const n = item?.number;
    if (!repo || !Number.isSafeInteger(n) || n < 1 || typeof item.body !== "string" || !item.body) return null;
    if (!sameThread(item, repo, n) || authorTrust(item, trust) === "hostile") return null;
    // Only the owner's records count: every session reads the owner from the repository, while approved lists differ.
    const owner = { owner: trust?.owner, accounts: [] };
    const records = threadComments(repo, n).filter((c) => isObject(c) && recordedHash(c.body, n) && authorTrust(c, owner) !== "hostile");
    // An owner's record with no usable ID could be the newest one: never fall back past it.
    if (!records.length || !records.every((c) => Number.isSafeInteger(c.id) && c.id > 0)) return null;
    const newest = records.reduce((a, b) => (b.id > a.id ? b : a));
    const edit = fetchEdits(repo.host, new Map([[newest.node_id, newest.body]]), repo).get(newest.node_id);
    if (!edit || edit.edited !== false || edit.body !== newest.body) return null;
    return recordedHash(newest.body, n) === bodyHash(item.body) ? newest.id : null;
  } catch {
    return null; // A page, a record or a repository ID that can't be read proves nothing.
  }
}

/** True when the repository owner's newest record on the item's thread, never edited, carries the hash of its live body. */
export const recordedBody = (item, trust, repo) => bodyRecordId(item, trust, repo) !== null;

// The footer lines a client may add or swap when it opens a pull request (PR #1749): each one a whole line, exactly.
const FOOTERS = ["_Generated by [Claude Code](https://claude.ai/code)_", "🤖 Generated with [Claude Code](https://claude.com/claude-code)"];
const SESSION = "https://claude.ai/code/session_";
const ID_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_";
const MAX_FOOTER_LINES = 4;
const isId = (id) => id.length > 0 && [...id].every((c) => ID_CHARS.includes(c));
const LINK_HEAD = `_Generated by [Claude Code](${SESSION}`;

function isFooterLine(line) {
  if (FOOTERS.includes(line)) return true;
  if (line.startsWith(LINK_HEAD) && line.endsWith(")_")) return isId(line.slice(LINK_HEAD.length, -2));
  return line.startsWith(SESSION) && isId(line.slice(SESSION.length));
}

// Only spaces, tabs and newlines count as whitespace at the very end: any other character is text.
function trimEnd(text, chars = " \t\n") {
  let end = text.length;
  while (end > 0 && chars.includes(text[end - 1])) end -= 1;
  return text.slice(0, end);
}

/**
 * The text as --expect compares it: CRLF as LF, each run of blank lines as one, a final footer block dropped (the last
 * `---` line and the 1 to 4 lines after it, not counting blank lines at the end, each blank or a whole footer line, at
 * least one a footer line), and no
 * whitespace at the very end. Nothing else changes, so a changed, added or removed word or line still differs.
 */
export function comparable(text) {
  const lines = [];
  for (const line of text.replaceAll("\r\n", "\n").split("\n")) {
    if (line !== "" || lines.at(-1) !== "") lines.push(line);
  }
  // Blank lines at the end don't count as footer lines. A space after a footer line does: that line is then text.
  const kept = trimEnd(lines.join("\n"), "\n").split("\n");
  const rule = kept.lastIndexOf("---");
  const after = rule < 0 ? [] : kept.slice(rule + 1);
  const blank = (line) => trimEnd(line, " \t") === "";
  const footer = after.length > 0 && after.length <= MAX_FOOTER_LINES && after.every((l) => blank(l) || isFooterLine(l)) && after.some(isFooterLine);
  return trimEnd((footer ? kept.slice(0, rule) : kept).join("\n"));
}

const UTF8 = () => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

// A file's text, or a fixed message that quotes none of it.
function readText(file) {
  let bytes;
  try {
    bytes = readFileSync(file);
  } catch {
    throw new Error(`can't read ${file}`);
  }
  try {
    return UTF8().decode(bytes);
  } catch {
    throw new Error(`${file} isn't UTF-8`);
  }
}

// The exact body of a saved response for #n. A file for another thread, or with no string body, is refused.
function savedBody(file, n) {
  const text = readText(file);
  let saved;
  try {
    saved = JSON.parse(text);
  } catch {
    throw new Error(`${file} isn't JSON`);
  }
  if (!isObject(saved) || typeof saved.body !== "string") throw new Error(`${file} has no string body`);
  if (!Number.isSafeInteger(saved.number) || String(saved.number) !== n) throw new Error(`${file} isn't the response for #${n}`);
  return saved.body;
}

function jsonLine([file, n, ...rest]) {
  const expect = rest.length === 2 && rest[0] === "--expect" ? rest[1] : "";
  if (!file || !/^[1-9]\d*$/.test(n ?? "") || (rest.length > 0 && !expect)) {
    process.stderr.write("body-record: usage: body-record.mjs line --json <saved.json> <n> [--expect <file>]\n");
    return 2;
  }
  let body;
  let wanted = null;
  try {
    body = savedBody(file, n);
    if (expect) wanted = readText(expect);
  } catch (error) {
    process.stderr.write(`body-record: ${error.message}. No record.\n`);
    return 2;
  }
  if (wanted !== null && comparable(wanted) !== comparable(body)) {
    process.stderr.write(`body-record: the body in ${file} isn't the text in ${expect}. No record.\n`);
    return 1;
  }
  process.stdout.write(`${recordLine(n, bodyHash(body))}\n`);
  return 0;
}

// #1943: the threads among the numbers whose live body no owner record proves, as one line to post. Numbers only: a
// body, a title or a comment is never printed, and an error prints nothing on stdout.
function missing(args) {
  const at = args.indexOf("--repo");
  const slug = at < 0 ? undefined : args[at + 1];
  const numbers = args.filter((_, i) => at < 0 || (i !== at && i !== at + 1));
  if (!numbers.length || !numbers.every((n) => /^[1-9]\d*$/.test(n)) || (at >= 0 && !slug)) {
    process.stderr.write("body-record: usage: body-record.mjs missing <n> [<n> ...] --repo <owner>/<repo>\n");
    return 2;
  }
  try {
    const repo = targetRepo(slug);
    if (!repo) throw new Error("no repository");
    const owner = ghApi(repo.host, [`repos/${repo.slug}`, "--jq", ".owner.login"]).trim();
    if (!isLogin(owner) || owner.endsWith("[bot]") || owner.toLowerCase() === "ghost") throw new Error("no owner");
    // The owner alone, as pr-size-trust.mjs reads it: no environment or local approval list widens who a record proves.
    const trust = { owner, accounts: [] };
    const unproved = [...new Set(numbers)].filter((n) => {
      const item = JSON.parse(ghApi(repo.host, [`repos/${repo.slug}/issues/${n}`]));
      if (!isObject(item)) throw new Error("invalid issue");
      return bodyRecordId(item, trust, repo) === null;
    });
    if (unproved.length) process.stdout.write(`Needs body records · ${unproved.map((n) => `#${n}`).join(", ")}\n`);
    return 0;
  } catch {
    // An API error can quote the text it failed on.
    process.stderr.write("body-record: could not read the repository or an issue. Nothing was listed.\n");
    return 2;
  }
}

function main(argv) {
  if (argv[0] === "missing") return missing(argv.slice(1));
  if (argv[0] === "line" && argv[1] === "--json") return jsonLine(argv.slice(2));
  const [command, file, n] = argv;
  if (command !== "line" || !file || !/^[1-9]\d*$/.test(n ?? "")) {
    process.stderr.write("body-record: usage: body-record.mjs line <file> <n>\n");
    return 2;
  }
  process.stdout.write(`${recordLine(n, bodyHash(readFileSync(file)))}\n`);
  return 0;
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file isn't this module.
  }
}

if (isMainModule()) process.exitCode = main(process.argv.slice(2));
