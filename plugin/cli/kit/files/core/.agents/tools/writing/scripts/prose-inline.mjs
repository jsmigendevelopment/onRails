// The inline part of prose-extract.mjs (#1112): what a reader sees inside one Markdown, MDX or HTML span. Every
// replacement keeps the newlines it removes, so a line counted in cleaned text is the same line in the file. Each scan
// runs in time linear in the text: paired tags and comments are found with indexOf, never a lazy pattern that a
// missing closing tag sends to the end of the file once per opening (#1141 review).

/** Where a kind of HTML or JSX attribute shows to a reader. */
const ATTRIBUTES = { alt: "alt", "aria-label": "alt", caption: "caption", title: "caption" };
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00A0", mdash: "\u2014", ndash: "\u2013", hellip: "\u2026", lsquo: "\u2018", rsquo: "\u2019", ldquo: "\u201C", rdquo: "\u201D" };
export const HAS_WORD = /[\p{L}\p{N}]/u;

const newlines = (s) => {
  let n = 0;
  for (let i = s.indexOf("\n"); i >= 0; i = s.indexOf("\n", i + 1)) n++;
  return n;
};
/** fill, then as many newlines as s had: what a removed span leaves behind. */
export const keep = (s, fill = " ") => fill + "\n".repeat(newlines(s));
/** The 0-based line offset of index in text. */
export const lineOffset = (text, index) => newlines(text.slice(0, index));

/** Text with HTML entities decoded. */
export function decode(text) {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{1,10});/gi, (all, name) => {
    if (name[0] === "#") {
      const point = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : all;
    }
    return ENTITIES[name.toLowerCase()] ?? all;
  });
}

/** Each span from open to close replaced by replace(span). An open with no close after it ends the scan. */
export function replaceBetween(text, open, close, replace = (s) => keep(s)) {
  let out = "", last = 0;
  for (let at = text.indexOf(open); at >= 0; at = text.indexOf(open, last)) {
    const end = text.indexOf(close, at + open.length);
    if (end < 0) break;
    out += text.slice(last, at) + replace(text.slice(at, end + close.length));
    last = end + close.length;
  }
  return out + text.slice(last);
}

// A line's container prefix: indentation, blockquote markers and list markers.
const LEAD = /(?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t])))*[ \t]*/y;

/** The container prefix of the line that starts at `from` in text. */
export function leadAt(text, from = 0) {
  LEAD.lastIndex = from;
  return LEAD.exec(text)[0];
}

/** A container prefix as the blockquotes it sits in (at most 8) and the indent of its text (at most 40). */
export function containerShape(lead) {
  const q = lead.lastIndexOf(">");
  const depth = Math.min(lead.split(">").length - 1, 8);
  const indent = lead.length - q - 1 - (q >= 0 && /[ \t]/.test(lead[q + 1] ?? "") ? 1 : 0);
  return { depth, indent: Math.min(indent, 40) };
}

// A newline that ends a paragraph in this container: inside the same blockquotes, a blank line, or a heading, quote,
// list item, fence, rule or setext underline indented at most 3 past the container's text. The quote markers are
// taken whole (a lookahead and a backreference), so taking fewer of them never makes a new quote.
const boundary = ({ depth, indent }) => new RegExp(
  String.raw`\n(?=((?:[ \t]{0,3}>[ \t]?){0,${depth}}))\1(?:[ \t]*(?=\n|$)|[ \t]{0,${indent + 3}}(?:#{1,6}(?=[ \t\n]|$)|>|[-*+][ \t]|\d{1,9}[.)][ \t]|\`{3}|~{3}|=+[ \t]*(?=\n|$)|(?:[-*_][ \t]*){3,}(?=\n|$)))`,
  "g",
);

/**
 * Where paragraphs end in text: `(from, shape)` gives the first paragraph boundary at or after `from` for a container
 * of that shape, or Infinity. Each shape keeps its last search: where it searched from and what it found. Asked about
 * an offset from there up to the boundary found, it answers from the cache; asked about an earlier offset, it searches
 * again, so the answer is always right (#1329).
 */
export function paragraphEnds(text) {
  // Both callers (replaceComments, notes-markdown.mjs) ask in order, so the cache answers almost every call and a pass
  // stays linear. A caller that asks out of order still gets the right answer, at the cost of a fresh search each time.
  const shapes = new Map();
  return (from, shape) => {
    const key = shape.depth * 64 + shape.indent;
    let s = shapes.get(key);
    if (!s) shapes.set(key, (s = { re: boundary(shape), from: -1, at: -1 }));
    if (from < s.from || s.at < from) {
      s.re.lastIndex = s.from = from;
      s.at = s.re.exec(text)?.index ?? Infinity;
    }
    return s.at;
  };
}

/**
 * Markdown comments hidden, newlines kept. A comment that opens a block (only its container's prefix before it) can
 * run over blank lines, as an HTML block does. One that starts mid-line is inline HTML and ends with its paragraph, so
 * with a paragraph boundary before the next "-->" it hides nothing. Each line's prefix is read once, and the next
 * "-->" and each container's next boundary are searched once per stretch of text.
 */
export function replaceComments(text) {
  const ends = paragraphEnds(text);
  let out = "", last = 0, close = -1, lineEnd = -1, start = 0, shape = null;
  for (let at = text.indexOf("<!--"), from; at >= 0; at = text.indexOf("<!--", from)) {
    from = at + 4;
    if (close < from) close = text.indexOf("-->", from);
    if (close < 0) break;
    if (at > lineEnd) {
      const lineStart = text.lastIndexOf("\n", at) + 1;
      lineEnd = text.indexOf("\n", at) >>> 0;
      const lead = leadAt(text, lineStart);
      start = lineStart + lead.length;
      shape = containerShape(lead);
    }
    if (at !== start && ends(at, shape) < close) continue;
    out += text.slice(last, at) + keep(text.slice(at, close + 3));
    last = from = close + 3;
  }
  return out + text.slice(last);
}

// Where the closing tag </name> starts at or after from in text, and where it ends. Searched in the text itself, not a
// lower-case copy, whose indexes drift where a letter changes length when lowered (İ).
function closingTag(text, name, from) {
  const tag = new RegExp(`</${name}`, "gi");
  tag.lastIndex = from;
  for (let m = tag.exec(text); m; tag.lastIndex = m.index + 1, m = tag.exec(text)) {
    const end = /^\s*>/.exec(text.slice(m.index + name.length + 2, m.index + name.length + 66));
    if (end) return { at: m.index, end: m.index + name.length + 2 + end[0].length };
  }
  return null;
}

/**
 * Each <name ...>inner</name> span, for the tag names given, replaced by replace(span, inner, index). A name with no
 * closing tag left is skipped from then on, so an unclosed tag costs one search, however often it opens.
 */
export function replacePairs(text, names, replace) {
  const open = new RegExp(`<(${names.join("|")})(?=[\\s/>])[^<>]*>`, "gi");
  const unclosed = new Set();
  let out = "", last = 0;
  for (let m = open.exec(text); m; m = open.exec(text)) {
    const name = m[1].toLowerCase();
    const close = unclosed.has(name) ? null : closingTag(text, name, open.lastIndex);
    if (!close) {
      unclosed.add(name);
      continue;
    }
    out += text.slice(last, m.index) + replace(text.slice(m.index, close.end), text.slice(open.lastIndex, close.at), m.index);
    last = open.lastIndex = close.end;
  }
  return out + text.slice(last);
}

// MDX {expressions}, outermost first, removed; a plain string literal ({"..."} or {'...'}) is visible and stays as its
// text. One pass with a depth count; an unclosed { leaves the rest as it is.
function expressions(text) {
  let out = "", last = 0, depth = 0, start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "{" && depth++ === 0) start = i;
    else if (text[i] === "}" && depth > 0 && --depth === 0) {
      const span = text.slice(start, i + 1);
      const literal = /^\{\s*(?:"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)')\s*\}$/.exec(span);
      out += text.slice(last, start) + (literal ? (literal[1] ?? literal[2]).replace(/\\(.)/g, "$1") : keep(span));
      last = i + 1;
    }
  }
  return out + text.slice(last);
}

// A URL, without the punctuation that ends the sentence around it.
function url(s) {
  let end = s.length;
  while (end > 0 && `.,;:!?'")]`.includes(s[end - 1])) end--;
  return keep(s.slice(0, end)) + s.slice(end);
}

const ATTRIBUTE = /([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|\{\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`)\s*\}|([^\s"'=<>`{}/]+))/g;
// An inline HTML element sits inside a line of text, so "tic<b>ket</b>" reads "ticket"; any other tag breaks words.
export const INLINE = new Set(["a", "abbr", "b", "bdi", "bdo", "cite", "data", "del", "dfn", "em", "i", "ins", "mark", "s", "small", "span", "strong", "sub", "sup", "time", "u"]);
// A tag runs to the next > with no < before it, so a stray < never scans past the next one.
export const TAG = /<\/?[A-Za-z][\w.:-]*(?:[\s/][^<>]*)?>/g;
// Link text may hold one level of [brackets]; neither part scans past a bracket it can't close. notes-markdown.mjs
// finds links with the same two patterns (#1151).
export const LINK_TEXT = String.raw`\[((?:[^\[\]\n]|\n(?!\n)|\[[^\[\]\n]*\])*)\]`;
export const LINK_DEST = String.raw`(\((?:[^()]|\([^()]*\))*\)|\[[^\[\]]*\])`;

/**
 * The visible part of an inline Markdown, MDX or HTML span. With `extras`, image alt text, captions and visible
 * attributes found on the way are pushed to it as { offset, text, kind }, offset being the line within `text`.
 */
export function visibleText(text, { mdx = false, extras = null } = {}) {
  let t = text;
  const extra = (s, index, kind) => {
    const clean = visibleText(s, { mdx }).replace(/\s+/g, " ").trim();
    if (extras && HAS_WORD.test(clean)) extras.push({ offset: lineOffset(t, index), text: clean, kind });
  };
  t = replaceBetween(t, "<!--", "-->");
  // Code, keyboard and attributed quotes (<q>) are not the writer's prose.
  t = t.replace(/(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g, (s) => keep(s));
  t = replacePairs(t, ["code", "kbd", "pre", "q", "samp", "script", "style", "var"], (s) => keep(s));
  t = replacePairs(t, ["figcaption"], (s, inner, index) => (extra(inner, index, "caption"), keep(s)));
  t = t.replace(new RegExp(`!${LINK_TEXT}${LINK_DEST}?`, "g"), (s, alt, dest, index) => {
    extra(alt, index, "alt");
    const title = /\s(?:"([^"]*)"|'([^']*)')\s*\)$/.exec(dest ?? "");
    if (title && dest.startsWith("(")) extra(title[1] ?? title[2], index, "caption");
    return keep(s);
  });
  t = t.replace(new RegExp(`${LINK_TEXT}${LINK_DEST}`, "g"), (s, label) => label + "\n".repeat(newlines(s) - newlines(label)));
  t = t.replace(/<(?:[a-z][a-z0-9+.-]*:[^\s<>]*|[^\s<>@]+@[^\s<>]+)>/gi, (s) => keep(s));
  t = t.replace(TAG, (s, index) => {
    for (const a of s.matchAll(ATTRIBUTE)) {
      const kind = ATTRIBUTES[a[1].toLowerCase()];
      if (kind) extra(a[2] ?? a[3] ?? a[4] ?? a[5] ?? a[6] ?? a[7], index, kind);
    }
    return keep(s, INLINE.has(/^<\/?([\w.:-]+)/.exec(s)[1].toLowerCase()) ? "" : " ");
  });
  t = t.replace(/\b(?:https?:\/\/|ftp:\/\/|mailto:|www\.)[^\s<>]*/gi, url);
  if (mdx) t = expressions(t);
  // Emphasis marks, and underscores at a word's edge; one inside a word (snake_case) stays part of it.
  t = t.replace(/(?<!\\)(?:\*+|~~)/g, "").replace(/(?<![\p{L}\p{N}\\])_+|_+(?![\p{L}\p{N}])/gu, "");
  t = t.replace(/\\([\\`*_{}[\]()#+\-.!|>~<])/g, "$1");
  return decode(t);
}
