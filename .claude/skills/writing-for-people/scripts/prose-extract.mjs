// The text a reader sees in a source file (#1112), as blocks for check-prose.mjs and the source checks (#1113).
// Markdown and MDX: headings, paragraphs, list items, table cells, image alt text and captions. SVG: <text>, <title>,
// <desc> and aria-label. Code, URLs, link destinations, MDX imports and attributed quotes are left out. No parser
// library: a line reader for blocks, then prose-inline.mjs for the inline parts. Every replacement keeps the newlines
// it removes, so a line counted in a cleaned block is the same line in the file.
import { decode, HAS_WORD, keep, lineOffset, replaceBetween, replacePairs, visibleText } from "./prose-inline.mjs";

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
    if (!m) continue;
    const kind = m[1] === "title" ? "heading" : "paragraph";
    if (!/^[|>][-+0-9]*$/.test(m[2])) {
      const value = m[2].replace(/^(["'])(.*)\1$/, "$2");
      if (value) raw.push({ kind, line: i + 1, parts: [value] });
      continue;
    }
    // A folded (>) or literal (|) block: the indented lines under the key, blank lines inside it kept.
    let last = i;
    for (let j = i + 1; j < end && (/^\s/.test(lines[j]) || !lines[j]); j++) if (lines[j].trim()) last = j;
    if (last > i) raw.push({ kind, line: i + 2, parts: lines.slice(i + 1, last + 1).map((l) => l.trim()) });
    i = last;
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

/**
 * True when a blockquote quotes someone, so its text is not the writer's prose: after at least one quoted line, its
 * last line is <cite>, or "--" and a space, an em or en dash, or "~", then a short name with no sentence punctuation.
 * A list item ("- "), an option ("--dry-run") or a GitHub alert ("[!NOTE]") never counts.
 */
export function attributed(parts) {
  const lines = parts.map((p) => p.trim()).filter(Boolean);
  if (lines.length < 2 || /^\[![A-Za-z]+\]/.test(lines[0])) return false;
  const last = lines.at(-1);
  if (/^<cite\b/i.test(last)) return true;
  const name = /^(?:--\s+|[\u2014\u2013~]\s*)(.+)$/.exec(last)?.[1] ?? "";
  return /^[\p{L}\p{N}][^.!?;:`*\[\]()<>]*$/u.test(name) && name.split(/\s+/).length <= 8;
}

/** The visible blocks of a Markdown or MDX file's text: [{ file, line, text, kind }]. */
export function extractMarkdown(file, src, { mdx = false } = {}) {
  // Comments and preformatted HTML can span lines: blank them first, newlines kept.
  const lines = replacePairs(replaceBetween(src, "<!--", "-->"), ["pre", "script", "style"], (s) => keep(s)).split("\n");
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
  const text = replacePairs(replaceBetween(src, "<!--", "-->"), ["style", "script"], (s) => keep(s));
  const out = [];
  const push = (value, index) => {
    const clean = svgText(value).split("\n").map((s) => s.trim()).join("\n");
    const lead = /^\n*/.exec(clean)[0].length;
    if (HAS_WORD.test(clean)) out.push({ file, line: lineOffset(text, index) + lead + 1, text: clean.slice(lead), kind: "svg-label" });
  };
  replacePairs(text, ["text", "title", "desc"], (span, inner, index) => (push(inner, index + span.indexOf(">") + 1), span));
  for (const m of text.matchAll(/\baria-label\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) push(m[1] ?? m[2], m.index);
  return out.sort((a, b) => a.line - b.line);
}

// The text inside an SVG text element. A CDATA section is text as it stands. Elsewhere an inline tag such as <tspan>
// goes without a space, since "tic<tspan>ket</tspan>" renders as one word, and entities are decoded.
function svgText(value) {
  let out = "", last = 0;
  const markup = (s) => decode(s.replace(/<[^<>]*>/g, (tag) => keep(tag, "")));
  for (let at = value.indexOf("<![CDATA["); at >= 0; at = value.indexOf("<![CDATA[", last)) {
    const end = value.indexOf("]]>", at + 9);
    if (end < 0) break;
    out += markup(value.slice(last, at)) + value.slice(at + 9, end);
    last = end + 3;
  }
  return out + markup(value.slice(last));
}

/** The visible blocks of a file, by its extension: SVG, or Markdown (MDX with .mdx). */
export function extractBlocks(file, text) {
  const src = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  return /\.svg$/i.test(file) ? extractSvg(file, src) : extractMarkdown(file, src, { mdx: /\.mdx$/i.test(file) });
}
