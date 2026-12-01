// The text a reader sees in a source file (#1112), as blocks for check-prose.mjs and the source checks (#1113).
// Markdown and MDX: headings, paragraphs, list items, table cells, image alt text and captions. SVG: <text>, <title>,
// <desc> and aria-label. Code, URLs, link destinations, MDX imports and attributed quotes are left out. No parser
// library: a line reader for blocks, then patterns for the inline parts. Every replacement keeps the newlines it
// removes, so a line counted in a cleaned block is the same line in the file.

/** Where a kind of HTML or JSX attribute shows to a reader. */
const ATTRIBUTES = { alt: "alt", "aria-label": "alt", caption: "caption", title: "caption" };
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00A0", mdash: "\u2014", ndash: "\u2013", hellip: "\u2026", lsquo: "\u2018", rsquo: "\u2019", ldquo: "\u201C", rdquo: "\u201D" };
const HAS_WORD = /[\p{L}\p{N}]/u;

const newlines = (s) => (s.match(/\n/g) ?? []).length;
/** fill, then as many newlines as s had: what a removed span leaves behind. */
const keep = (s, fill = " ") => fill + "\n".repeat(newlines(s));
/** The 0-based line offset of index in text. */
export const lineOffset = (text, index) => newlines(text.slice(0, index));

function decode(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, name) => {
    if (name[0] === "#") {
      const point = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : all;
    }
    return ENTITIES[name.toLowerCase()] ?? all;
  });
}

// An attribute's value: "x", 'x', or in JSX {"x"}, {'x'} or {`x`}.
const ATTRIBUTE = /([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|\{\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`)\s*\})/g;
const TAG = /<\/?[A-Za-z][\w.:-]*(?:\s+(?:[^\s=>/"'{]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|\{[^{}]*\}|[^\s>"'{]+))?))*\s*\/?>/g;
const LINK_TEXT = String.raw`\[((?:[^\[\]\n]|\n(?!\n)|\[[^\]]*\])*)\]`;
const LINK_DEST = String.raw`(\((?:[^()]|\([^()]*\))*\)|\[[^\]]*\])`;

/**
 * The visible part of an inline Markdown, MDX or HTML span. With `extras`, image alt text, captions and visible
 * attributes found on the way are pushed to it as { offset, text, kind }, offset being the line within `text`.
 */
export function visibleText(text, { mdx = false, extras = null } = {}) {
  const extra = (s, index, kind) => {
    const clean = visibleText(s, { mdx }).replace(/\s+/g, " ").trim();
    if (extras && HAS_WORD.test(clean)) extras.push({ offset: lineOffset(t, index), text: clean, kind });
  };
  let t = text.replace(/<!--[\s\S]*?-->/g, (s) => keep(s));
  // Code, keyboard and attributed quotes (<q>) are not the writer's prose.
  t = t.replace(/(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g, (s) => keep(s));
  t = t.replace(/<(code|kbd|pre|q|samp|script|style|var)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, (s) => keep(s));
  t = t.replace(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption\s*>/gi, (s, inner, index) => (extra(inner, index, "caption"), keep(s)));
  t = t.replace(new RegExp(`!${LINK_TEXT}${LINK_DEST}?`, "g"), (s, alt, dest, index) => {
    extra(alt, index, "alt");
    const title = /^\([^]*?\s+(?:"([^"]*)"|'([^']*)')\s*\)$/.exec(dest ?? "");
    if (title) extra(title[1] ?? title[2], index, "caption");
    return keep(s);
  });
  t = t.replace(new RegExp(`${LINK_TEXT}${LINK_DEST}`, "g"), (s, label) => label + "\n".repeat(newlines(s) - newlines(label)));
  t = t.replace(/<(?:[a-z][a-z0-9+.-]*:[^\s<>]*|[^\s<>@]+@[^\s<>]+)>/gi, (s) => keep(s));
  t = t.replace(TAG, (s, index) => {
    for (const a of s.matchAll(ATTRIBUTE)) {
      const kind = ATTRIBUTES[a[1].toLowerCase()];
      if (kind) extra(a[2] ?? a[3] ?? a[4] ?? a[5] ?? a[6], index, kind);
    }
    return keep(s);
  });
  t = t.replace(/\b(?:https?:\/\/|ftp:\/\/|mailto:|www\.)[^\s<>]*[^\s<>.,;:!?'")\]]/gi, (s) => keep(s));
  if (mdx) for (let before = ""; before !== t; ) [before, t] = [t, t.replace(/\{[^{}]*\}/g, (s) => keep(s))];
  // Emphasis marks, and underscores at a word's edge; one inside a word (snake_case) stays part of it.
  t = t.replace(/(?<!\\)(?:\*+|~~)/g, "").replace(/(?<![\p{L}\p{N}\\])_+|_+(?![\p{L}\p{N}])/gu, "");
  t = t.replace(/\\([\\`*_{}[\]()#+\-.!|>~<])/g, "$1");
  return decode(t);
}

// The blocks' text: inline parts cleaned, each line trimmed, the newlines kept. Empty blocks are dropped.
function toBlocks(file, raw, mdx) {
  const out = [];
  for (const b of raw) {
    const extras = [];
    const text = visibleText(b.parts.join("\n"), { mdx, extras }).split("\n").map((s) => s.trim()).join("\n");
    if (HAS_WORD.test(text)) out.push({ file, line: b.line, text, kind: b.kind });
    for (const e of extras) out.push({ file, line: b.line + e.offset, text: e.text, kind: e.kind });
  }
  return out.sort((a, b) => a.line - b.line);
}

// YAML front matter's visible fields: the title and the description a page shows.
function frontMatter(lines, raw) {
  if (lines[0]?.trim() !== "---") return 0;
  const end = lines.findIndex((l, i) => i > 0 && /^(?:---|\.\.\.)\s*$/.test(l));
  if (end < 0) return 0;
  for (let i = 1; i < end; i++) {
    const m = /^(title|description|summary)\s*:\s*(.*?)\s*$/.exec(lines[i]);
    const value = m?.[2].replace(/^(["'])(.*)\1$/, "$2");
    if (value && !/^[|>]/.test(value)) raw.push({ kind: m[1] === "title" ? "heading" : "paragraph", line: i + 1, parts: [value] });
  }
  return end + 1;
}

const SEPARATOR = /^ {0,3}\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

// A table row's cells. Code spans are blanked first, so a pipe inside one doesn't split the cell.
function cells(line, n) {
  const masked = line.replace(/(`+)(?!`)(.*?[^`])\1(?!`)/g, (s) => " ".repeat(s.length));
  const out = [];
  let start = 0;
  const bounds = [...masked.matchAll(/(?<!\\)\|/g)].map((m) => m.index);
  for (const end of [...bounds, line.length]) {
    const cell = line.slice(start, end).trim();
    if (cell) out.push({ kind: "cell", line: n, parts: [cell] });
    start = end + 1;
  }
  return out;
}

// A blockquote whose last line names who said it, or that ends with <cite>, quotes someone: it is not prose to check.
const attributed = (parts) => /^(?:[\u2014\u2013~]|-{1,2})\s*\S|^<cite\b/i.test(parts.findLast((p) => p.trim())?.trim() ?? "");

/** The visible blocks of a Markdown or MDX file's text: [{ file, line, text, kind }]. */
export function extractMarkdown(file, src, { mdx = false } = {}) {
  // Comments and preformatted HTML can span lines: blank them first, newlines kept.
  const lines = src.replace(/<!--[\s\S]*?-->|<(pre|script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, (s) => keep(s)).split("\n");
  const raw = [];
  let cur = null, fence = null, table = false, skipToBlank = false;
  const flush = () => {
    if (cur && !(cur.kind === "quote" && attributed(cur.parts))) raw.push({ ...cur, kind: cur.kind === "quote" ? "paragraph" : cur.kind });
    cur = null;
  };
  const start = (kind, n, text) => {
    flush();
    cur = { kind, line: n, parts: [text] };
  };
  for (let i = frontMatter(lines, raw); i < lines.length; i++) {
    const line = lines[i], n = i + 1;
    if (fence) {
      if (new RegExp(`^ {0,3}${fence[0]}{${fence.length},}\\s*$`).test(line)) fence = null;
      continue;
    }
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (open || !line.trim() || (mdx && /^(?:import|export)\s/.test(line)) || /^ {0,3}\[[^\]]+\]:\s*\S/.test(line)) {
      flush();
      fence = open ? open[1] : null;
      table = false;
      // An MDX import or export runs to the next blank line.
      skipToBlank = Boolean(line.trim()) && !open && (skipToBlank || /^(?:import|export)\s/.test(line));
    } else if (skipToBlank) continue;
    else if (table || (line.includes("|") && SEPARATOR.test(lines[i + 1] ?? "") && lines[i + 1].includes("-"))) {
      flush();
      table = true;
      if (!SEPARATOR.test(line)) raw.push(...cells(line, n));
    } else readLine(line, n);
  }
  flush();
  return toBlocks(file, raw, mdx);

  function readLine(line, n) {
    const heading = /^ {0,3}#{1,6}(?:\s+(.*?))?(?:\s+#+)?\s*$/.exec(line);
    const quote = /^ {0,3}(?:>\s?)+(.*)$/.exec(line);
    const item = /^\s*(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/.exec(line);
    if (heading) {
      start("heading", n, heading[1] ?? "");
      flush();
    } else if (/^ {0,3}(?:=+|-+)\s*$/.test(line) && cur?.kind === "paragraph") {
      cur.kind = "heading"; // a setext heading: the paragraph above the underline
      flush();
    } else if (/^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) flush();
    else if (quote && cur?.kind === "quote") cur.parts.push(quote[1]);
    else if (quote) start("quote", n, quote[1]);
    else if (item) start("item", n, item[1]);
    else if (cur) cur.parts.push(line.trim());
    // Indented code: an indented line after a blank, unless it continues a list item.
    else if (!/^(?: {4}|\t)/.test(line) || raw.at(-1)?.kind === "item") start("paragraph", n, line.trim());
  }
}

/** The visible text of an SVG figure: <text>, <title>, <desc> and aria-label, each as an svg-label block. */
export function extractSvg(file, src) {
  const text = src.replace(/<!--[\s\S]*?-->|<(style|script)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, (s) => keep(s));
  const out = [];
  const push = (value, index) => {
    const clean = decode(value.replace(/<[^>]*>/g, (s) => keep(s))).split("\n").map((s) => s.trim()).join("\n");
    const lead = /^\n*/.exec(clean)[0].length;
    if (HAS_WORD.test(clean)) out.push({ file, line: lineOffset(text, index) + lead + 1, text: clean.slice(lead), kind: "svg-label" });
  };
  for (const m of text.matchAll(/<(text|title|desc)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)) push(m[2], m.index + m[0].indexOf(">") + 1);
  for (const m of text.matchAll(/\baria-label\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) push(m[1] ?? m[2], m.index);
  return out.sort((a, b) => a.line - b.line);
}

/** The visible blocks of a file, by its extension: SVG, or Markdown (MDX with .mdx). */
export function extractBlocks(file, text) {
  const src = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  return /\.svg$/i.test(file) ? extractSvg(file, src) : extractMarkdown(file, src, { mdx: /\.mdx$/i.test(file) });
}
