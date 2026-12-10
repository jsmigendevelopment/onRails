#!/usr/bin/env node
// Body records (#1691). Where GitHub refuses GraphQL with HTTP 403, REST can't say who edited an issue's or a pull
// request's body. So the repository owner's login vouches for the exact text instead: a comment on the same thread whose first line is
// `Body record for #<n>: sha256 <hex>`, the SHA-256 of the REST body's UTF-8 bytes. Only the owner's newest record counts,
// and only while #1597's REST proof shows it unedited. Every doubt leaves the text unproved, as it was before.
// No pattern runs over a comment or a body: the first line is cut at the first newline and compared as a string.
//   node body-record.mjs line <file> <n>   prints the record line for the text in <file>, and reads no network.
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { authorTrust } from "./trust.mjs";
import { editRoute, fetchEdits, ghApi } from "./trust-live.mjs";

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

/** True when the repository owner's newest record on the item's thread, never edited, carries the hash of its live body. */
export function recordedBody(item, trust, repo) {
  try {
    const n = item?.number;
    if (!repo || !Number.isSafeInteger(n) || n < 1 || typeof item.body !== "string" || !item.body) return false;
    if (!sameThread(item, repo, n) || authorTrust(item, trust) === "hostile") return false;
    // Only the owner's records count: every session reads the owner from the repository, while approved lists differ.
    const owner = { owner: trust?.owner, accounts: [] };
    const records = threadComments(repo, n).filter((c) => isObject(c) && recordedHash(c.body, n) && authorTrust(c, owner) !== "hostile");
    // An owner's record with no usable ID could be the newest one: never fall back past it.
    if (!records.length || !records.every((c) => Number.isSafeInteger(c.id) && c.id > 0)) return false;
    const newest = records.reduce((a, b) => (b.id > a.id ? b : a));
    const edit = fetchEdits(repo.host, new Map([[newest.node_id, newest.body]]), repo).get(newest.node_id);
    if (!edit || edit.edited !== false || edit.body !== newest.body) return false;
    return recordedHash(newest.body, n) === bodyHash(item.body);
  } catch {
    return false; // A page, a record or a repository ID that can't be read proves nothing.
  }
}

function main([command, file, n]) {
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
