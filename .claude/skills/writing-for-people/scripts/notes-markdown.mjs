// Notes and links in a Markdown or MDX source (#1151, part of #1113), for check-notes.mjs: footnote definitions
// ([^id]: ...), the references to them, and the body's links with the block each sits in. One pass over the lines, in
// document order, blanks front matter, fences, indented code, comments, scripts and styles, each character but a
// newline made a space, so an index in the cleaned text is its place in the file, and a comment opened inside code
// hides nothing. Every step is linear: notes-links.mjs finds the links, a block is found from a link's line through
// one index built once, and nothing walks back.
import { blank, findLinks, label, maskCode } from "./notes-links.mjs";
import { extractMarkdown, FENCE, frontMatterClose } from "./prose-extract.mjs";

const NOTE = /^ {0,3}\[\^([^\]\s]+)\]:[ \t]?(.*)$/;
// A link reference definition: a label, then a destination and an optional title, alone on the rest of the line or
// on the next. Anything else after the label makes the line prose, as in CommonMark.
const DEFINITION = /^ {0,3}\[((?:[^\[\]\\\n]|\\.)+)\]:(.*)$/;
const DESTINATION = /^[ \t]*(?:<([^<>\n]*)>|(\S+))(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^()]*\)))?[ \t]*$/;
const INDENTED = /^(?: {4}|\t)/;
const ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])\s/;
// A line that starts a block of its own, so it can't continue a note's paragraph.
const STARTS = /^ {0,3}(?:#{1,6}(?:\s|$)|>|[-*+]\s|\d{1,9}[.)]\s|\[\^[^\]\s]+\]:|`{3}|~{3})/;
// What hides text from a reader until it closes: a comment, a script or a style. One that starts a line can run over
// blank lines; one that starts mid-line is inline HTML and closes within its paragraph, or hides nothing.
const HIDDEN = /<!--|<(script|style)(?=[\s/>])/gi;

// Blanks what HIDDEN opens, line by line. One left open hides the lines after it up to its close; one that never
// closes, or a mid-line one with a blank line before its close, hides nothing, as in check-prose.mjs. The next close
// and the next blank line are each searched once per stretch of text, so the pass is linear.
function hider(text) {
  const lower = text.toLowerCase();
  const next = new Map(), dead = new Set();
  const blanks = /\n[ \t]*\n/g;
  let blankAt = -1;
  // The first close at or after `from`, reusing the last search while it still lies ahead.
  const closeAfter = (close, from) => {
    if (!(next.get(close) >= from)) next.set(close, lower.indexOf(close, from));
    return next.get(close);
  };
  const paragraphHolds = (from, to) => {
    if (blankAt < from) {
      blanks.lastIndex = from;
      blankAt = blanks.exec(text)?.index ?? Infinity;
    }
    return blankAt >= to;
  };
  let open = null;
  const stop = (lowerLine, at, close) => (close === "-->" ? at + 3 : (lowerLine.indexOf(">", at) + 1 || lowerLine.length));
  const clean = (line, offset) => {
    const lowerLine = line.toLowerCase();
    let out = "", from = 0;
    if (open) {
      const at = lowerLine.indexOf(open);
      if (at < 0) return blank(line);
      from = stop(lowerLine, at, open);
      out = blank(line.slice(0, from));
      open = null;
    }
    // Code spans on the line are masked first, so `<!--` in one is text.
    const masked = maskCode(line);
    HIDDEN.lastIndex = from;
    for (let m = HIDDEN.exec(masked); m; m = HIDDEN.exec(masked)) {
      const close = m[1] ? `</${m[1].toLowerCase()}` : "-->";
      if (dead.has(close)) continue;
      const at = lowerLine.indexOf(close, m.index + m[0].length);
      if (at >= 0) {
        const end = stop(lowerLine, at, close);
        out += line.slice(from, m.index) + blank(line.slice(m.index, end));
        from = HIDDEN.lastIndex = end;
      } else {
        const far = closeAfter(close, offset + m.index + m[0].length);
        if (far < 0) dead.add(close);
        else if (/^ {0,3}$/.test(masked.slice(0, m.index)) || paragraphHolds(offset + m.index, far)) {
          open = close;
          return out + line.slice(from, m.index) + blank(line.slice(m.index));
        }
      }
    }
    return out + line.slice(from);
  };
  return { clean, isOpen: () => open !== null };
}

// The line after YAML front matter, or 0 when there is none. Front matter is metadata, not the reader's sentence.
const frontMatterEnd = (lines) => frontMatterClose(lines) + 1;

// The pattern that closes a fence its opening line starts.
const closer = (open) => new RegExp(`^ {0,3}${open[1][0]}{${open[1].length},}\\s*$`);

// The body with everything hidden, notes and reference definitions blanked; the notes; the definitions by label.
function scan(text) {
  const lines = text.split("\n"), notes = [], defs = new Map(), hide = hider(text);
  let fence = null, noteFence = null, note = null, code = false, list = false, prevBlank = true, at = 0;
  const front = frontMatterEnd(lines);
  for (let i = 0; i < lines.length; at += lines[i].length + 1, i++) {
    const line = lines[i], empty = !line.trim();
    if (i < front) lines[i] = blank(line);
    else if (hide.isOpen()) {
      const rest = hide.clean(line, at);
      if (note) note.parts.push(rest.trim());
      lines[i] = note ? blank(line) : rest;
    } else if (fence) {
      if (fence.test(line)) fence = null;
      lines[i] = blank(line);
      // A note runs on over indented lines, blank lines between them, and lines that continue its paragraph.
    } else if (note && (empty || INDENTED.test(line) || (!prevBlank && !STARTS.test(line)))) {
      note.parts.push(noteLine(line, at));
      lines[i] = blank(line);
    } else {
      note = noteFence = null;
      lines[i] = readLine(i, at);
    }
    prevBlank = empty;
  }
  return { body: lines.join("\n"), defs, notes: notes.map((n) => ({ id: n.id, key: label(n.id), line: n.line, text: n.parts.join("\n").trim() })) };

  // A line that continues a note. A fenced block in a note is code: its text is left out, so a Source: line or a
  // link in it counts for nothing.
  function noteLine(line, offset) {
    if (noteFence) {
      if (noteFence.test(line.trim())) noteFence = null;
      return "";
    }
    const open = FENCE.exec(line.trim());
    if (open) noteFence = closer(open);
    return open ? "" : hide.clean(line, offset).trim();
  }

  // One line outside fences, notes and hidden text: a note, a definition, a fence or code is blanked, prose kept.
  function readLine(i, offset) {
    const line = lines[i], empty = !line.trim();
    const def = NOTE.exec(line), ref = DEFINITION.exec(line), open = FENCE.exec(line);
    const own = ref && !ref[1].startsWith("^") ? (ref[2].trim() ? DESTINATION.exec(ref[2]) : DESTINATION.exec(lines[i + 1] ?? "")) : null;
    if (open) fence = closer(open);
    else if (def) {
      notes.push((note = { id: def[1], line: i + 1, parts: [] }));
      note.parts.push(noteLine(def[2], offset));
    }
    else if (own) {
      // A destination on the next line makes that line part of the definition.
      if (!ref[2].trim()) lines[i + 1] = blank(lines[i + 1]);
      if (!defs.has(label(ref[1]))) defs.set(label(ref[1]), own[1] ?? own[2]);
    } else if ((code && (empty || INDENTED.test(line))) || (!empty && prevBlank && !list && INDENTED.test(line))) code = true;
    else {
      code = false;
      if (ITEM.test(line)) list = true;
      else if (!empty && prevBlank && !/^\s/.test(line)) list = false;
      return hide.clean(line, offset);
    }
    return blank(line);
  }
}

// The 1-based line of each index in text, found by binary search over the line starts.
function lineFinder(text) {
  const starts = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return (index) => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

const lineCount = (text) => {
  let n = 0;
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) n++;
  return n;
};

// The block a link on this line sits in, from one forward index of line to blocks, built once: blocks overlap only
// on the line of a table row or an image, so it holds about one entry a line. Several blocks on a line: the first 8
// short ones are searched for the link's title, so a link never costs more than a fixed amount of text.
function blockFinder(blocks) {
  const byLine = new Map();
  for (const b of blocks) {
    b.lower = b.text.length <= 300 ? b.text.toLowerCase() : null;
    for (let l = b.line, end = b.line + lineCount(b.text); l <= end; l++) {
      if (!byLine.has(l)) byLine.set(l, []);
      byLine.get(l).push(b);
    }
  }
  return (line, title) => {
    const near = byLine.get(line) ?? [];
    if (near.length < 2 || !title) return near[0] ?? null;
    const lower = title.toLowerCase();
    return near.slice(0, 8).find((b) => b.lower?.includes(lower)) ?? near[0];
  };
}

/**
 * A Markdown or MDX source read for its notes: { blocks, links, notes, refs }.
 * With `visitLinks(notes)`, send each body link to the returned visitor instead of keeping a second record for it.
 */
export function readMarkdown(file, src, visitLinks) {
  const { body, defs, notes } = scan(src);
  const lineOf = lineFinder(src);
  const blocks = extractMarkdown(file, body, { mdx: /\.mdx$/i.test(file) });
  const blockAt = blockFinder(blocks);
  const doc = { blocks, links: [], notes: [], refs: [] };
  const noteRefs = [];
  for (const n of notes) {
    const inner = findLinks(n.text, defs);
    doc.notes.push({ ...n, links: inner.links });
    // A note that cites itself is still unused.
    for (const r of inner.refs) if (label(r.id) !== n.key) noteRefs.push({ id: r.id, key: label(r.id), line: n.line });
  }
  const visit = visitLinks?.(doc.notes);
  const found = findLinks(body, defs, (href, title, index, source) => {
    const line = lineOf(index);
    const block = blockAt(line, title);
    if (visit) visit(href, title, line, source, block);
    else doc.links.push({ href, title, index, source, line, block });
  });
  doc.refs = found.refs.map((r) => ({ id: r.id, key: label(r.id), line: lineOf(r.index) })).concat(noteRefs);
  return doc;
}
