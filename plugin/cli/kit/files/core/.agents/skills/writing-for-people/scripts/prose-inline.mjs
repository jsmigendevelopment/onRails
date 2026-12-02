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

/**
 * Markdown comments hidden, newlines kept. A comment that starts a line can run over blank lines, as an HTML block
 * does. One that starts mid-line is inline HTML and ends with its paragraph, so with a blank line before the next
 * "-->" it hides nothing. The next "-->" and the next blank line are each searched once per stretch of text.
 */
export function replaceComments(text) {
  let out = "", last = 0, close = -1, blankAt = -1;
  const blanks = /\n[ \t]*\n/g;
  for (let at = text.indexOf("<!--"), from; at >= 0; at = text.indexOf("<!--", from)) {
    from = at + 4;
    if (close < from) close = text.indexOf("-->", from);
    if (close < 0) break;
    let k = at;
    while (k > 0 && at - k < 4 && text[k - 1] === " ") k--;
    if (!(k === 0 || text[k - 1] === "\n") || at - k > 3) {
      if (blankAt < at) {
        blanks.lastIndex = at;
        blankAt = blanks.exec(text)?.index ?? Infinity;
      }
      if (blankAt < close) continue;
    }
    out += text.slice(last, at) + keep(text.slice(at, close + 3));
    last = from = close + 3;
  }
  return out + text.slice(last);
}

// Where the closing tag </name> starts at or after from in lower (the text in lower case), and where it ends.
function closingTag(lower, name, from) {
  for (let at = lower.indexOf(`</${name}`, from); at >= 0; at = lower.indexOf(`</${name}`, at + 1)) {
    const end = /^\s*>/.exec(lower.slice(at + name.length + 2, at + name.length + 66));
    if (end) return { at, end: at + name.length + 2 + end[0].length };
  }
  return null;
}

/**
 * Each <name ...>inner</name> span, for the tag names given, replaced by replace(span, inner, index). A name with no
 * closing tag left is skipped from then on, so an unclosed tag costs one search, however often it opens.
 */
export function replacePairs(text, names, replace) {
  const lower = text.toLowerCase();
  const open = new RegExp(`<(${names.join("|")})(?=[\\s/>])[^<>]*>`, "gi");
  const unclosed = new Set();
  let out = "", last = 0;
  for (let m = open.exec(text); m; m = open.exec(text)) {
    const name = m[1].toLowerCase();
    const close = unclosed.has(name) ? null : closingTag(lower, name, open.lastIndex);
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
