// Notes and links in a Markdown or MDX source (#1113), for check-notes.mjs: footnote definitions ([^id]: ...), the
// references to them, and the body's links with the block each sits in. Code (fences, indented code, inline code,
// <code> and <pre>) and HTML comments are blanked first, each character but a newline made a space, so an index in the
// cleaned text is its place in the file. Every pattern is linear: the link patterns are prose-inline.mjs's, inline
// code is paired by run length in one pass, and nothing scans ahead from each line.
import { extractMarkdown } from "./prose-extract.mjs";
import { attributes, blank } from "./prose-html.mjs";
import { decode, LINK_DEST, LINK_TEXT, replaceBetween, replacePairs, visibleText } from "./prose-inline.mjs";

const NOTE = /^ {0,3}\[\^([^\]\s]+)\]:[ \t]?(.*)$/;
const DEFINITION = /^ {0,3}\[((?:[^\[\]\\\n]|\\.)+)\]:[ \t]*(?:<([^<>\n]*)>|(\S+))/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const INDENTED = /^(?: {4}|\t)/;
const ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])\s/;
// A line that starts a block of its own, so it can't continue a note's paragraph.
const STARTS = /^ {0,3}(?:#{1,6}(?:\s|$)|>|[-*+]\s|\d{1,9}[.)]\s|\[\^[^\]\s]+\]:|`{3}|~{3})/;
const REF = /\[\^([^\]\s]+)\]/g;
const LINK = new RegExp(`${LINK_TEXT}${LINK_DEST}`, "g");
const IMAGE = new RegExp(`!${LINK_TEXT}${LINK_DEST}?`, "g");
const SHORTCUT = new RegExp(LINK_TEXT, "g");
const AUTOLINK = /<((?:https?|ftp|mailto):[^\s<>]*)>/gi;
const BARE = /\b(?:https?:\/\/|www\.)[^\s<>]*/gi;

/** A link label or note ID as Markdown matches it: any case, any run of spaces. */
export const label = (s) => s.trim().replace(/\s+/g, " ").toLowerCase();

// A URL without the punctuation that ends the sentence around it.
function trimUrl(s) {
  let end = s.length;
  while (end > 0 && `.,;:!?'")]`.includes(s[end - 1])) end--;
  return s.slice(0, end);
}

// An inline destination, "(<url> 'title')" or "(url 'title')", as the URL it leads to.
function destination(dest) {
  const inner = dest.slice(1, -1).trim();
  const url = inner.startsWith("<") ? inner.slice(1, inner.indexOf(">") >>> 0) : inner.split(/\s/)[0];
  return decode(url).replace(/\\([!-/:-@[-`{-~])/g, "$1");
}

// Each run of backticks paired with the next run of the same length in its paragraph, and the span between blanked.
function maskCode(text) {
  return text.split(/(\n[ \t]*\n)/).map((chunk) => {
    const runs = [...chunk.matchAll(/`+/g)];
    const next = [], seen = new Map();
    for (let i = runs.length - 1; i >= 0; i--) {
      next[i] = seen.get(runs[i][0].length) ?? -1;
      seen.set(runs[i][0].length, i);
    }
    let out = "", last = 0;
    for (let i = 0; i < runs.length; i++) {
      if (next[i] < 0) continue;
      const end = runs[next[i]].index + runs[next[i]][0].length;
      out += chunk.slice(last, runs[i].index) + blank(chunk.slice(runs[i].index, end));
      last = end;
      i = next[i];
    }
    return out + chunk.slice(last);
  }).join("");
}

// The body with notes, reference definitions, fences and indented code blanked; the notes; the definitions by label.
function scan(text) {
  const lines = text.split("\n"), notes = [], defs = new Map();
  let fence = null, note = null, code = false, list = false, prevBlank = true;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], empty = !line.trim();
    const drop = () => {
      lines[i] = blank(line);
      prevBlank = empty;
    };
    if (fence) {
      if (new RegExp(`^ {0,3}${fence[0]}{${fence.length},}\\s*$`).test(line)) fence = null;
      drop();
      continue;
    }
    // A note runs on over indented lines, blank lines between them, and lines that continue its paragraph.
    if (note && (empty || INDENTED.test(line) || (!prevBlank && !STARTS.test(line)))) {
      note.parts.push(line.trim());
      drop();
      continue;
    }
    note = null;
    const def = NOTE.exec(line), ref = DEFINITION.exec(line), open = FENCE.exec(line);
    if (open) fence = open[1];
    else if (def) notes.push((note = { id: def[1], line: i + 1, parts: [def[2]] }));
    else if (ref && !ref[1].startsWith("^")) defs.set(label(ref[1]), defs.get(label(ref[1])) ?? ref[2] ?? ref[3]);
    else if ((code && (empty || INDENTED.test(line))) || (!empty && prevBlank && !list && INDENTED.test(line))) code = true;
    else {
      code = false;
      if (ITEM.test(line)) list = true;
      else if (!empty && prevBlank && !/^\s/.test(line)) list = false;
      prevBlank = empty;
      continue;
    }
    drop();
  }
  return { body: lines.join("\n"), defs, notes: notes.map((n) => ({ id: n.id, key: label(n.id), line: n.line, text: n.parts.join("\n").trim() })) };
}

/** The links and note references in a span of Markdown: { links: [{ href, title, index, source }], refs: [{ id, index }] }. */
export function findLinks(text, defs) {
  const links = [];
  const add = (href, title, index, source = false) => {
    links.push({ href, title: visibleText(title).replace(REF, "").replace(/\s+/g, " ").trim(), index, source });
  };
  let t = replacePairs(maskCode(text), ["code", "kbd", "samp", "var"], blank);
  const refs = [...t.matchAll(REF)].map((m) => ({ id: m[1], index: m.index }));
  t = replacePairs(t, ["a"], (span, inner, index) => {
    const a = attributes(span.slice(0, span.indexOf(">") + 1));
    if (a.has("href")) add(a.get("href"), inner, index, a.has("data-source"));
    return blank(span);
  });
  // An <a> never closed still leads somewhere: its title is the text after it, to the next tag or blank line.
  t = t.replace(/<a(?=[\s/>])[^<>]*>/gi, (tag, index) => {
    const a = attributes(tag);
    const after = t.slice(index + tag.length, index + tag.length + 200).split(/<|\n[ \t]*\n/)[0];
    if (a.has("href")) add(a.get("href"), after, index, a.has("data-source"));
    return blank(tag);
  });
  // An image's alt text can hold a link or a URL, which a page prints as plain words.
  t = t.replace(IMAGE, (s, alt, dest, index) => {
    const rest = alt.replace(LINK, (l, text_, to, at) => (to.startsWith("(") && add(destination(to), text_, index + 2 + at), blank(l)));
    for (const m of rest.matchAll(BARE)) add(trimUrl(m[0]), trimUrl(m[0]), index + 2 + m.index);
    return blank(s);
  });
  t = t.replace(LINK, (s, label_, dest, index) => {
    if (label_.startsWith("^")) return s;
    const href = dest.startsWith("(") ? destination(dest) : defs.get(label(dest.slice(1, -1) || label_));
    if (href !== undefined) add(href, label_, index);
    return blank(s);
  });
  t = t.replace(SHORTCUT, (s, label_, index) => {
    const href = label_.startsWith("^") ? undefined : defs.get(label(label_));
    if (href === undefined) return s;
    add(href, label_, index);
    return blank(s);
  });
  t = t.replace(AUTOLINK, (s, url, index) => (add(url, url, index), blank(s)));
  for (const m of t.matchAll(BARE)) add(trimUrl(m[0]), trimUrl(m[0]), m.index);
  return { links, refs };
}

// The last index in a sorted list whose value is at most v, or -1.
function lastAtMost(sorted, v) {
  let lo = -1, hi = sorted.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (sorted[mid] <= v) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

// The 1-based line of each index in text.
function lineFinder(text) {
  const starts = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return (index) => lastAtMost(starts, index) + 1;
}

// The block a link on this line sits in: one that covers the line and shows the title, else the first that covers it.
// One forward index from each line to the blocks that cover it, built once: blocks don't overlap but for one-line
// extras, so it holds about one entry a line.
function blockFinder(blocks) {
  const byLine = new Map();
  for (const b of blocks) {
    const end = b.line + lineCount(b.text);
    for (let l = b.line; l <= end; l++) {
      if (!byLine.has(l)) byLine.set(l, []);
      byLine.get(l).push(b);
    }
  }
  return (line, title) => {
    const near = byLine.get(line) ?? [];
    if (near.length < 2 || !title) return near[0] ?? null;
    // Several blocks on one line (table cells, alt text): the first 50 short ones are searched for the title, so a
    // long paragraph full of links is never scanned once per link.
    const lower = title.toLowerCase();
    return near.slice(0, 50).find((b) => b.text.length <= 2000 && b.text.toLowerCase().includes(lower)) ?? near[0];
  };
}

function lineCount(text) {
  let n = 0;
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) n++;
  return n;
}

/** A Markdown or MDX source read for its notes, in the shape readHtml (prose-html.mjs) gives a page. */
export function readMarkdown(file, src) {
  const text = replacePairs(replaceBetween(src, "<!--", "-->", blank), ["pre", "script", "style"], blank);
  const { body, defs, notes } = scan(text);
  const lineOf = lineFinder(src);
  const blocks = extractMarkdown(file, body, { mdx: /\.mdx$/i.test(file) }).map((b) => ({ ...b, links: [], attribute: b.kind === "alt" }));
  const blockAt = blockFinder(blocks);
  const found = findLinks(body, defs);
  const doc = { blocks, links: [], notes: [], refs: found.refs.map((r) => ({ id: r.id, key: label(r.id), line: lineOf(r.index) })), unrecognised: [] };
  for (const l of found.links) {
    const line = lineOf(l.index);
    doc.links.push({ ...l, line, block: blockAt(line, l.title) });
  }
  for (const n of notes) {
    const inner = findLinks(n.text, defs);
    doc.notes.push({ ...n, links: inner.links });
    doc.refs.push(...inner.refs.map((r) => ({ id: r.id, key: label(r.id), line: n.line })));
  }
  return doc;
}
