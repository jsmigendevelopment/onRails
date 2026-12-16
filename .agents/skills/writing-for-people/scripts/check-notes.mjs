// The evidence pass for a piece with notes (#1151 and #1152, from #1113 and #1108): every note reference resolves, every
// note names its source, one note ID never points at two sources, and with --footnotes no source-only link prints its
// title in the reader's sentence.
//   node .agents/skills/writing-for-people/scripts/check-notes.mjs [--footnotes] [--sources <file>] [--json] <file>...
// Reads Markdown (.md, .markdown, .mdx) and rendered pages (.html, .htm). It never opens a URL.
// Prints "<file>:<line> <rule>: <found> -> <fix>" per finding, or with --json an array of
// { file, line, rule, level, found, fix }. Exit 1 when a finding blocks, 2 on a usage error or an unreadable file,
// else 0. Every step is linear in the input. Dependency-free, Node 22+.
import { readFileSync, realpathSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { formatFinding } from "./check-prose.mjs";
import { readHtml } from "./notes-html.mjs";
import { readMarkdown } from "./notes-markdown.mjs";
import { decode } from "./prose-inline.mjs";
import { printable } from "./prose-rules.mjs";

const USAGE = "Usage: check-notes.mjs [--footnotes] [--sources <file>] [--json] <file.md or file.html>...";
const MARKDOWN = /\.(?:md|markdown|mdx)$/i;
const HTML = /\.html?$/i;
const SOURCE_LINE = /^[ \t]*sources?[ \t]*:[ \t]*\S/im;
const MOVE = "move the source to a note and leave only the note marker in the sentence";
const UNKNOWN = "render notes in a known form (references/checks.md), or check the Markdown the page renders from";

class UsageError extends Error {}

// A %-escape of a letter, digit or -._~ means the same as the character itself.
const unescape = (all, hex) => {
  const c = String.fromCharCode(parseInt(hex, 16));
  return /[\w.~-]/.test(c) ? c : all;
};

/**
 * A URL as a key that ignores what doesn't change where it leads: case, the scheme, "www.", a default port, a trailing
 * dot or slash, index.html, entities, needless %-escapes and utm_ tracking parameters. Without `fragment`, the #part is
 * dropped too, so a link to any part of a source matches it.
 */
export function sourceKey(href, { fragment = false } = {}) {
  let u = decode(String(href)).trim().replace(/^<(.*)>$/s, "$1").replace(/%([0-9a-f]{2})/gi, unescape);
  u = u.toLowerCase().replace(/^(?:[a-z][a-z0-9+.-]*:)?\/\//, "").replace(/^www\./, "");
  const hostEnd = u.search(/[/?#]|$/);
  u = u.slice(0, hostEnd).replace(/:(?:80|443)$/, "").replace(/\.$/, "") + u.slice(hostEnd);
  const hash = u.includes("#") ? u.indexOf("#") : u.length;
  const ask = u.slice(0, hash).includes("?") ? u.indexOf("?") : hash;
  let path = u.slice(0, ask).replace(/\/index\.html?$/, "");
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

// The opening words of the block a link sits in, so a reader can find the sentence. Worked out once per block, so a
// block full of findings costs one pass.
function opening(block) {
  if (!block) return "";
  if (block.opening === undefined) {
    const text = block.text.slice(0, 400).replace(/\[\^[^\]\s]+\]/g, "").replace(/\s+/g, " ").trim();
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
    if (!byId.has(n.key)) byId.set(n.key, []);
    byId.get(n.key).push(n);
  }
  for (const r of doc.refs) if (!byId.has(r.key)) add(r.line, "broken-ref", "block", `reference "${r.id}" has no note`, `add a note "${r.id}", or fix the marker`);
  const used = new Set(doc.refs.map((r) => r.key));
  for (const [id, notes] of byId) {
    for (const n of notes) {
      if (!sourcesOf(n).length && !SOURCE_LINE.test(n.text)) add(n.line, "note-no-source", "block", `note "${n.id}" names no source`, "add the source's link, or a line that starts Source:");
    }
    const first = identity(notes[0]);
    const other = notes.find((n) => identity(n) !== first);
    if (other) add(other.line, "note-two-sources", "block", `note "${notes[0].id}" points at ${shown(notes[0])} and ${shown(other)}`, "give each source its own note ID");
    if (!used.has(id)) add(notes[0].line, "unused-note", "warn", `note "${notes[0].id}" is never referenced`, "reference it in the text, or delete it");
  }
  return out;
}

// A relative link's page is unknown, so it matches a source by the end of its path (#1150): the source
// docs.example.org/guide/lanes ends in guide/lanes and in lanes. Only the last TAIL segments count, so a long path
// costs a bounded number of keys.
const TAIL = 8;
const ABSOLUTE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const tail = (href) => sourceKey(href).replace(/^(?:\.{1,2}\/|\/)+/, "").split("/").slice(-TAIL).join("/");
function addTails(key, into) {
  const parts = key.split("/").slice(1);
  for (let i = Math.max(0, parts.length - TAIL); i < parts.length; i++) into.add(parts.slice(i).join("/"));
}

// The source set and repeated finding text can be reused while a document's links pass through.
function strayFinder(file, notes, listed, out) {
  const keys = new Set(listed.map((u) => sourceKey(u)));
  for (const n of notes) for (const l of sourcesOf(n)) keys.add(sourceKey(l.href));
  const tails = new Set();
  for (const k of keys) addTails(k, tails);
  // Many links share one destination, so each destination's key is worked out once.
  const listedAt = new Map();
  const isListed = (href) => {
    if (!listedAt.has(href)) listedAt.set(href, keys.has(sourceKey(href)) || (!ABSOLUTE.test(href.trim()) && tails.has(tail(href))));
    return listedAt.get(href);
  };
  let lastTitle, lastBlock, found;
  return (href, title, line, source, block) => {
    const external = href.trim() && !href.trim().startsWith("#");
    if (!source && !(external && isListed(href))) return;
    const shown = title || href;
    if (lastTitle !== shown || lastBlock !== block) {
      lastTitle = shown;
      lastBlock = block;
      found = `"${shown}" in "${opening(block)}"`;
    }
    out.push({ file, line, rule: "source-in-prose", level: "block", found, fix: MOVE });
  };
}

/** source-in-prose: a body link whose destination is also in a note or the source list, or that is marked data-source. */
export function checkStrays(file, doc, listed = []) {
  const out = [];
  const visit = strayFinder(file, doc.notes, listed, out);
  for (const l of doc.links) visit(l.href, l.title, l.line, l.source, l.block);
  return out;
}

/** Every finding for one Markdown file's text, or a rendered page's when the name ends .html or .htm. */
export function checkText(file, text, { footnotes = false, sources = [] } = {}) {
  const src = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const html = HTML.test(file);
  const strays = [];
  const visit = footnotes ? (notes) => strayFinder(file, notes, sources, strays) : undefined;
  const doc = html ? readHtml(src) : readMarkdown(file, src, visit);
  const notes = checkNotes(file, doc);
  // Note-like markup no known form pairs could hide a broken note, so with --footnotes it fails closed.
  const odd = footnotes ? (doc.unrecognised ?? []).map((u) => ({ file, line: u.line, rule: "notes-unrecognised", level: "block", found: u.what, fix: UNKNOWN })) : [];
  const body = html && footnotes ? checkStrays(file, doc, sources) : strays;
  const findings = notes.length || odd.length ? notes.concat(body, odd) : body;
  // V8 allocates a sorting buffer even when the findings are already in document order.
  for (let i = 1; i < findings.length; i++) {
    if (findings[i - 1].line > findings[i].line) return findings.sort((a, b) => a.line - b.line);
  }
  return findings;
}

/** The URLs in a source list: one a line, its first word; a line that starts with # is a comment. */
export function sourceList(text) {
  return text.replace(/^\uFEFF/, "").split(/\r?\n|\r/).map((l) => l.trim().split(/\s/)[0]).filter((u) => u && !u.startsWith("#"));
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
  if (args.files.length === 0) throw new UsageError("name at least one Markdown file or rendered page");
  for (const f of args.files) {
    if (!MARKDOWN.test(f) && !HTML.test(f)) throw new UsageError(`${f}: not a Markdown file (.md, .markdown, .mdx) or a page (.html, .htm)`);
  }
  return args;
}

function main(argv) {
  const args = parseArgs(argv);
  const sources = args.sources === null ? [] : sourceList(readInput(args.sources, "source list"));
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
