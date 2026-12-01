// The evidence pass for a piece with notes (#1113, #1108): every note reference resolves, every note names its
// source, one note ID never points at two sources, and with --footnotes no source-only link prints its title in the
// reader's sentence.
//   node .agents/skills/writing-for-people/scripts/check-notes.mjs [--footnotes] [--sources <file>] [--json] <file>...
// Reads the rendered page (.html, .htm) or, when no render exists, the Markdown (.md, .markdown, .mdx). It never
// opens a URL. Prints "<file>:<line> <rule>: <found> -> <fix>" per finding, or with --json an array of
// { file, line, rule, level, found, fix }. Exit 1 when a finding blocks, 2 on a usage error or an unreadable file,
// else 0. Dependency-free, Node 22+.
import { readFileSync, realpathSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { formatFinding } from "./check-prose.mjs";
import { readMarkdown } from "./notes-markdown.mjs";
import { readHtml } from "./prose-html.mjs";
import { decode, HAS_WORD } from "./prose-inline.mjs";
import { printable } from "./prose-rules.mjs";

const USAGE = "Usage: check-notes.mjs [--footnotes] [--sources <file>] [--json] <file.html|file.md>...";
const HTML = /\.html?$/i;
const MARKDOWN = /\.(?:md|markdown|mdx)$/i;
const SOURCE_LINE = /^[ \t]*sources?[ \t]*:[ \t]*\S/im;
const URLS = /\b(?:https?:\/\/|www\.)[^\s<>"']+/gi;
const MOVE = "move the source to a note and leave only the note marker in the sentence";

class UsageError extends Error {}

/**
 * A URL as a key that ignores what doesn't change where it leads: case, the scheme, "www.", a trailing slash, entities,
 * needless %-escapes and utm_ tracking parameters. Without `fragment`, the #part is dropped too, so a link to any part
 * of a source matches it.
 */
export function sourceKey(href, { fragment = false } = {}) {
  let u = decode(String(href)).trim().replace(/^<(.*)>$/s, "$1");
  u = u.replace(/%([0-9a-f]{2})/gi, (all, hex) => (/[\w.~-]/.test(String.fromCharCode(parseInt(hex, 16))) ? String.fromCharCode(parseInt(hex, 16)) : all));
  u = u.toLowerCase().replace(/^(?:[a-z][a-z0-9+.-]*:)?\/\//, "").replace(/^www\./, "");
  const hash = u.includes("#") ? u.indexOf("#") : u.length;
  const ask = u.slice(0, hash).includes("?") ? u.indexOf("?") : hash;
  let path = u.slice(0, ask);
  while (path.endsWith("/")) path = path.slice(0, -1);
  const query = u.slice(ask + 1, hash).split("&").filter((p) => p && !p.startsWith("utm_")).join("&");
  return path + (query ? `?${query}` : "") + (fragment ? u.slice(hash) : "");
}

// A note's sources: its links that lead out of the page. A link back to the reference (#...) is not one.
const sourcesOf = (note) => note.links.filter((l) => l.href.trim() && !l.href.trim().startsWith("#"));
// What a note points at: its source URLs, or its Source: line when it has no link.
function identity(note) {
  const urls = [...new Set(sourcesOf(note).map((l) => sourceKey(l.href, { fragment: true })))].sort();
  return urls.join(" ") || (SOURCE_LINE.exec(note.text)?.[0].trim().toLowerCase() ?? "");
}
const shown = (note) => sourcesOf(note)[0]?.href ?? (SOURCE_LINE.exec(note.text)?.[0].trim() || "no source");
const key = (x) => x.key ?? x.id;

// The opening words of the block a link sits in, so a reader can find the sentence. Worked out once per block, so a
// block full of findings costs one pass.
function opening(block) {
  if (!block) return "";
  if (block.opening === undefined) {
    const text = block.text.replace(/\[\^[^\]\s]+\]/g, "").replace(/\s+/g, " ").trim();
    block.opening = text.length > 60 ? `${text.slice(0, 57)}...` : text;
  }
  return block.opening;
}

/** Findings for one document's references and notes (rules broken-ref, note-no-source, note-two-sources, unused-note). */
export function checkNotes(file, doc) {
  const out = [];
  const add = (line, rule, level, found, fix) => out.push({ file, line, rule, level, found, fix });
  const byId = new Map();
  for (const n of doc.notes) {
    if (!byId.has(key(n))) byId.set(key(n), []);
    byId.get(key(n)).push(n);
  }
  for (const r of doc.refs) if (!byId.has(key(r))) add(r.line, "broken-ref", "block", `reference "${r.id}" has no note`, `add a note "${r.id}", or fix the marker`);
  const used = new Set(doc.refs.map(key));
  for (const [id, notes] of byId) {
    for (const n of notes) {
      if (!sourcesOf(n).length && !SOURCE_LINE.test(n.text)) add(n.line, "note-no-source", "block", `note "${n.id}" names no source`, "add the source's link, or a line that starts Source:");
    }
    const firstIdentity = identity(notes[0]);
    const other = notes.find((n) => identity(n) !== firstIdentity);
    if (other) add(other.line, "note-two-sources", "block", `note "${notes[0].id}" points at ${shown(notes[0])} and ${shown(other)}`, "give each source its own note ID");
    if (!used.has(id)) add(notes[0].line, "unused-note", "warn", `note "${notes[0].id}" is never referenced`, "reference it in the text, or delete it");
  }
  return out;
}

/**
 * source-in-prose: a body link whose destination is also in a note or the source list, or that is marked
 * data-source; and a source's URL printed in alt text, which can't hold a link.
 */
export function checkStrays(file, doc, listed = []) {
  const keys = new Set(listed.map((u) => sourceKey(u)));
  for (const n of doc.notes) for (const l of sourcesOf(n)) keys.add(sourceKey(l.href));
  const out = [];
  const add = (line, title, block) => out.push({ file, line, rule: "source-in-prose", level: "block", found: `"${title}" in "${opening(block)}"`, fix: MOVE });
  for (const l of doc.links) {
    const external = l.href.trim() && !l.href.trim().startsWith("#");
    if (l.source || (external && keys.has(sourceKey(l.href)))) add(l.line, l.title || l.href, l.block);
  }
  for (const b of doc.blocks.filter((x) => x.kind === "alt" && !x.note?.confirmed)) {
    const url = [...b.text.matchAll(URLS)].find((m) => keys.has(sourceKey(m[0])))?.[0];
    if (url) add(b.line, url, b);
  }
  return out;
}

/** Every finding for one file's text. */
export function checkText(file, text, { footnotes = false, sources = [] } = {}) {
  const src = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const doc = HTML.test(file) ? readHtml(src, { notes: true }) : readMarkdown(file, src);
  const odd = footnotes ? unrecognised(file, doc) : [];
  return [...odd, ...checkNotes(file, doc), ...(footnotes ? checkStrays(file, doc, sources) : [])].sort((a, b) => a.line - b.line);
}

/** notes-unrecognised: note-like markup in no form the reader knows. It fails, so such notes never pass unchecked. */
function unrecognised(file, doc) {
  const first = doc.unrecognised?.[0];
  if (!first) return [];
  const more = doc.unrecognised.length > 1 ? ` (and ${doc.unrecognised.length - 1} more)` : "";
  const fix = "render footnotes in a known form (GitHub, pandoc, Hugo, markdown-it, id=\"fn-<id>\"), or run on the Markdown";
  return [{ file, line: first.line, rule: "notes-unrecognised", level: "block", found: `${first.what}${more}`, fix }];
}

function readInput(path, what) {
  try {
    if (!statSync(path).isFile()) throw new UsageError(`${path}: not a file`);
    return readFileSync(path, "utf8");
  } catch (error) {
    if (error instanceof UsageError) throw error;
    throw new UsageError(`${path}: ${error.code === "ENOENT" ? `no such ${what}` : error.code ?? error.message}`);
  }
}

function parseArgs(argv) {
  const args = { footnotes: false, json: false, sources: null, files: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--footnotes") args.footnotes = true;
    else if (argv[i] === "--json") args.json = true;
    else if (argv[i] === "--sources" && i + 1 < argv.length) args.sources = argv[++i];
    else if (argv[i].startsWith("--")) throw new UsageError(`unknown option ${argv[i]}`);
    else args.files.push(argv[i]);
  }
  if (args.files.length === 0) throw new UsageError("name at least one HTML or Markdown file");
  for (const f of args.files) if (!HTML.test(f) && !MARKDOWN.test(f)) throw new UsageError(`${f}: not an HTML or Markdown file`);
  return args;
}

function main(argv) {
  const args = parseArgs(argv);
  const sources = args.sources === null ? [] : readInput(args.sources, "source list").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  const texts = args.files.map((f) => [f, readInput(f, "file")]);
  const safe = (f) => ({ ...f, file: printable(f.file), found: printable(f.found), fix: printable(f.fix) });
  const findings = texts.flatMap(([f, text]) => checkText(f, text, { footnotes: args.footnotes, sources })).map(safe);
  if (args.json) console.log(JSON.stringify(findings, null, 2));
  else for (const f of findings) console.log(formatFinding(f));
  return findings.some((f) => f.level === "block") ? 1 : 0;
}

/** True when node started this file, also through a symlinked file or folder (as in check-prose.mjs). */
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false; // An argv[1] that names no file (a REPL, a loader's stand-in) isn't this module.
  }
}

if (isMainModule()) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(`check-notes.mjs: ${printable(error.message)}\n${USAGE}`);
    process.exitCode = 2;
  }
}
