// The text a reader sees in a source file (#1112), as blocks for check-prose.mjs and the source checks (#1113).
// Markdown and MDX: headings, paragraphs, list items, table cells, image alt text and captions. SVG: <text>, <title>,
// <desc> and aria-label. Code, URLs, link destinations, MDX imports and attributed quotes are left out. No parser
// library: a line reader for blocks, then prose-inline.mjs for the inline parts. Every replacement keeps the newlines
// it removes, so a line counted in a cleaned block is the same line in the file.
import { decode, HAS_WORD, keep, lineOffset, replaceBetween, replaceComments, replacePairs, visibleText } from "./prose-inline.mjs";

// A code fence opens a line. A backtick fence's info string holds no backtick, so "```a`b" is text.
export const FENCE = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/;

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
// A line YAML front matter can hold: blank, a comment, a plain or quoted key, a list item, a complex key ("? ") or its
// value (": "), or an indented continuation.
const YAML_LINE = /^(?:\s*(?:#.*)?|(?:[^\s:#?"'-][^:]*|"(?:[^"\\]|\\.)*"|'(?:[^']|'')*')[ \t]*:(?:\s.*)?|[-?:](?:\s.*)?|\s+\S.*)$/;

// A value that opens a flow sequence or mapping: a key or a list item's dash, then "[" or "{".
const FLOW_VALUE = /^(?:[^:#\s][^:#]*:|\s*-)[ \t]+(?=[[{])/;

// How many flow brackets ([ or {) are still open at the end of a front matter line that starts `depth` deep. A bracket
// inside quotes or a comment doesn't count, nor one in a plain value ("title: a [b"): only a value that opens a flow.
function flowDepth(line, depth) {
  let i = depth > 0 ? 0 : FLOW_VALUE.exec(line)?.[0].length;
  if (i === undefined) return 0;
  // A quote opens a scalar only where one starts: after a bracket, a comma or a colon, so "don't" holds no quote.
  for (let quote = "", prev = "["; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote) quote = "";
      else if (c === "\\" && quote === '"') i++;
    } else if ((c === '"' || c === "'") && "[{,:".includes(prev)) quote = c;
    else if (c === "#" && /\s/.test(line[i - 1])) break;
    else if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") depth = Math.max(depth - 1, 0);
    if (!quote && !/\s/.test(c)) prev = c;
  }
  return depth;
}

/**
 * The index of the line that closes YAML front matter, or -1 when the page has none. Front matter opens at line 1 with
 * a key on the next line, as Pandoc reads it, and holds only YAML lines: a rule with a blank line or prose below it is
 * no front matter. A flow sequence or mapping can run on over lines that look like no YAML alone ("tags: [a," then
 * "b]"), so a line inside an open one counts too (#1329).
 */
export function frontMatterClose(lines) {
  if (lines[0]?.trim() !== "---" || !lines[1]?.trim()) return -1;
  const end = lines.findIndex((l, i) => i > 0 && /^(?:---|\.\.\.)\s*$/.test(l));
  if (end < 0) return -1;
  let depth = 0;
  for (let i = 1; i < end; i++) {
    if (depth === 0 && !YAML_LINE.test(lines[i])) return -1;
    depth = flowDepth(lines[i], depth);
  }
  // A flow still open at the closing rule is no YAML, so the lines it swallowed are prose a reader sees.
  return depth === 0 ? end : -1;
}

function frontMatter(lines, raw) {
  const end = frontMatterClose(lines);
  if (end < 0) return 0;
  for (let i = 1; i < end; i++) {
    const key = /^(title|description|summary)[ \t]*:/.exec(lines[i]);
    if (!key) continue;
    // The value runs on over the indented lines under the key (a wrapped plain or quoted value, or a > or | block),
    // blank lines inside it kept, so each part is one line of the file.
    let last = i;
    for (let j = i + 1; j < end && (/^\s/.test(lines[j]) || !lines[j]); j++) if (lines[j].trim()) last = j;
    const first = lines[i].slice(key[0].length).trim();
    const parts = [/^[|>][-+0-9]*$/.test(first) ? "" : first, ...lines.slice(i + 1, last + 1).map((l) => l.trim())];
    const quote = /^["']/.exec(parts[0])?.[0];
    if (quote && parts[last - i].endsWith(quote) && (last > i || parts[0].length > 1)) {
      parts[0] = parts[0].slice(1);
      parts[last - i] = parts[last - i].slice(0, -1);
    }
    if (parts.some((p) => p)) raw.push({ kind: key[1] === "title" ? "heading" : "paragraph", line: i + 1, parts });
    i = last;
  }
  return end + 1;
}

// Tested on the line with its end trimmed, so no two runs of spaces meet at the end of the pattern.
const SEPARATOR = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?$/;
const isSeparator = (line) => SEPARATOR.test(line.trimEnd());

// An ATX heading's text ("" when empty), or null when the line is not one. Worked by hand, not by one pattern: a lazy
// group next to a run of spaces takes time squared in the run's length.
function headingText(line) {
  const open = /^ {0,3}#{1,6}(?=[ \t]|$)/.exec(line);
  if (!open) return null;
  let text = line.slice(open[0].length).trim();
  let end = text.length;
  while (end > 0 && text[end - 1] === "#") end--;
  // A closing run of #, after a space or alone, is not part of the heading.
  if (end === 0 || text[end - 1] === " " || text[end - 1] === "\t") text = text.slice(0, end).trimEnd();
  return text;
}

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
 * last line is <cite>, or "--" and a space, an em or en dash, or "~", then a name or a source (#1146): before any comma,
 * one to four capitalised words ("Ada Lovelace") or "A", "An" or "The" and one or two words ("A team"), then a title
 * or a work ("Grace Hopper, Navy"); at most 8 words and no sentence punctuation. A first word of any part in
 * SENTENCE_WORDS, a helping verb in VERBS anywhere ("The ticket is done"), a list item ("- "), an option ("--dry-run") or a GitHub alert
 * ("[!NOTE]") never counts. Nor does an order (#1518): two or more words in capitals ("SHIP IT"), a pronoun or adverb
 * in ORDER_WORDS after the first word ("Ship It Now"), or a part after a comma that opens lower-case with no particle
 * ("Ada Lovelace, ship it today"). Anything else is read: fail closed.
 */
export const attributed = (parts) => attribution(parts) !== null;

// First words that open a sentence or an instruction, never a name: "— Then link it" is the writer's own text.
const SENTENCE_WORDS = new Set(["then", "and", "but", "so", "or", "now", "next", "also", "just", "please", "if", "when",
  "see", "read", "open", "run", "use", "add", "make", "do", "don't", "click", "go", "try", "check", "link", "keep", "set"]);
// Lower-case words a name can hold after its first word: "Ludwig van Beethoven", "Catherine of Aragon".
const PARTICLES = new Set(["de", "van", "von", "der", "den", "da", "di", "du", "le", "la", "of", "y"]);
// Helping verbs: a dash line that holds one is a clause ("The ticket is done"), not a name.
const VERBS = new Set(["is", "are", "was", "were", "be", "been", "has", "have", "had", "will", "would", "can", "could",
  "should", "must", "does", "did"]);

// Pronouns and adverbs an order holds after its verb ("Ship It Now", "Write Tests First"), never a name's words (#1518).
const ORDER_WORDS = new Set(["it", "its", "they", "them", "we", "us", "you", "your", "our", "me", "my", "this", "that",
  "these", "those", "now", "every", "first", "all", "each", "here", "there", "today", "always", "never", "again"]);

// True when a dash line's text names who said the quote, as attributed() describes.
function isSource(name) {
  if (!/^\p{Lu}[^.!?;:`*\[\]()<>]*$/u.test(name) || name.split(/\s+/).length > 8) return false;
  // Each part between commas is checked, so "Ada Lovelace, then link it" or "Grace Hopper, it was done" is read.
  const parts = name.split(",").map((p) => p.trim().split(/\s+/).filter(Boolean)).filter((p) => p.length);
  const opens = (p) => SENTENCE_WORDS.has(p[0].toLowerCase().replace(/\u2019/g, "'"));
  if (parts.some(opens) || parts.flat().some((w) => VERBS.has(w.toLowerCase()))) return false;
  // An order: two or more words in capitals ("SHIP IT"), an order word after the first ("Ship It Now"), or a part
  // after a comma that opens lower-case with no particle ("Ada Lovelace, ship it today"). A lone acronym is a source.
  const words = parts[0];
  if (words.length > 1 && words.every((w) => /\p{L}/u.test(w) && w === w.toUpperCase())) return false;
  if (parts.flat().slice(1).some((w) => ORDER_WORDS.has(w.toLowerCase()))) return false;
  if (parts.slice(1).some((p) => /^\p{Ll}/u.test(p[0]) && !PARTICLES.has(p[0]))) return false;
  if (/^(?:A|An|The)$/.test(words[0]) && words.length >= 2 && words.length <= 3) return true;
  return words.length <= 4 && words.every((w, i) => /^\p{Lu}/u.test(w) || (i > 0 && PARTICLES.has(w)));
}

// The attribution line of a quote, as { index, name }: index in parts, and the name the reader still sees, which is
// checked like any other text. null when the quote is not attributed.
function attribution(parts) {
  const lines = parts.map((p) => p.trim()).filter(Boolean);
  if (lines.length < 2 || /^\[![A-Za-z]+\]/.test(lines[0])) return null;
  const last = lines.at(-1);
  const index = parts.findLastIndex((p) => p.trim());
  if (/^<cite\b/i.test(last)) return { index, name: last };
  const name = /^(?:--\s+|[\u2014\u2013~]\s*)(.+)$/.exec(last)?.[1] ?? "";
  return isSource(name) ? { index, name } : null;
}

/**
 * The visible blocks of a Markdown or MDX file's text: [{ file, line, text, kind }]. `original` is the text before any
 * caller cleaned it, line for line, so a fence is judged by the line as written.
 */
export function extractMarkdown(file, src, { mdx = false, original = src } = {}) {
  // Comments and preformatted HTML can span lines: blank them first, newlines kept. A fence opens only where the line
  // as written opens one: "```js <!-- `x` -->" has a backtick in its info string before the comment is blanked.
  const lines = replacePairs(replaceComments(src), ["pre", "script", "style"], (s) => keep(s)).split("\n");
  const written = original.split("\n");
  const raw = [];
  let cur = null, fence = null, table = false, skipToBlank = false;
  const flush = () => {
    const quoted = cur?.kind === "quote" ? attribution(cur.parts) : null;
    // An attributed quote's words are someone else's: only its attribution line is read.
    if (quoted) raw.push({ kind: "paragraph", line: cur.line + quoted.index, parts: [quoted.name] });
    else if (cur) raw.push({ ...cur, kind: cur.kind === "quote" ? "paragraph" : cur.kind });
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
    const open = FENCE.test(written[i] ?? "") ? FENCE.exec(line) : null;
    if (open || !line.trim() || (mdx && /^(?:import|export)\s/.test(line)) || /^ {0,3}\[[^\]]+\]:\s*\S/.test(line)) {
      flush();
      fence = open ? open[1] : null;
      table = false;
      // An MDX import or export runs to the next blank line.
      skipToBlank = Boolean(line.trim()) && !open && (skipToBlank || /^(?:import|export)\s/.test(line));
    } else if (skipToBlank) continue;
    else if (table || (line.includes("|") && isSeparator(lines[i + 1] ?? "") && lines[i + 1].includes("-"))) {
      flush();
      table = true;
      if (!isSeparator(line)) raw.push(...cells(line, n));
    } else readLine(line, n);
  }
  flush();
  return toBlocks(file, raw, mdx);

  function readLine(line, n) {
    const heading = headingText(line);
    const quote = /^ {0,3}(?:>\s?)+(.*)$/.exec(line);
    const item = /^\s*(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/.exec(line);
    if (heading !== null) {
      start("heading", n, heading);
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

/** The visible text of an SVG figure: <text>, <title>, <desc> and aria-label, each as an svg-label block. A block
 * whose placed tspans may only kern one line also has `joined`: that reading with them joined with no space (#1146). */
export function extractSvg(file, src) {
  const text = replacePairs(replaceBetween(src, "<!--", "-->"), ["style", "script"], (s) => keep(s));
  const out = [];
  const push = (value, index, open = "") => {
    const [clean, joined] = svgText(value, open).map((t) => t.split("\n").map((s) => s.trim()).join("\n"));
    const lead = /^\n*/.exec(clean)[0].length;
    if (!HAS_WORD.test(clean)) return;
    const block = { file, line: lineOffset(text, index) + lead + 1, text: clean.slice(lead), kind: "svg-label" };
    out.push(joined === clean ? block : { ...block, joined: joined.slice(lead) });
  };
  // Elements are paired on a copy with each CDATA section's < and > hidden, so "</text>" inside CDATA is text, not the
  // element's end. The copy has the same length, so its indexes read the inner text from the real file.
  replacePairs(maskCdata(text), ["text", "title", "desc"], (span, inner, index) => {
    const at = index + span.indexOf(">") + 1;
    push(text.slice(at, at + inner.length), at, span.slice(0, span.indexOf(">") + 1));
    return span;
  });
  for (const m of text.matchAll(/\baria-label\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) push(m[1] ?? m[2], m.index);
  return out.sort((a, b) => a.line - b.line);
}

// The text with every closed CDATA section's < and > replaced by spaces: same length, same newlines.
function maskCdata(text) {
  let out = "", last = 0;
  for (let at = text.indexOf("<![CDATA["); at >= 0; at = text.indexOf("<![CDATA[", last)) {
    const end = text.indexOf("]]>", at + 9);
    if (end < 0) break;
    out += text.slice(last, at + 9) + text.slice(at + 9, end).replace(/[<>]/g, " ");
    last = end;
  }
  return out + text.slice(last);
}

// A <tspan> placed with x, y or dy starts a new line of the label.
const PLACED = /^<tspan\b[^<>]*\s(?:x|y|dy)\s*=/i;
// A dy that keeps the line (0, 0em, 0px, +0, 0.0), and a quoted attribute's trimmed value in a tag, or undefined.
const ZERO = /^[+-]?(?:0+(?:\.0*)?|\.0+)(?:[a-z]+|%)?$/i;
const attr = (tag, name) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag)?.slice(1).find((v) => v !== undefined)?.trim();

// The text inside an SVG text element, as [spaced, joined]. CDATA is text as it stands; elsewhere entities are decoded and
// an inline tag goes without a space ("tic<tspan>ket</tspan>" is one word) unless placed. A placed tspan that keeps the
// line (no y or the line's y, no dy or a dy of 0) may kern a word, as some editors export it: joined, it has no space.
function svgText(value, open) {
  const out = ["", ""];
  let last = 0, y = attr(open, "y");
  const keepsLine = (tag) => {
    const ty = attr(tag, "y"), dy = attr(tag, "dy"), flat = dy === undefined || ZERO.test(dy);
    const same = flat && (ty === undefined || (y !== undefined && (ty === y || Number(ty) === Number(y))));
    y = flat ? ty ?? y : undefined;
    return same;
  };
  // The split's odd parts are the tags.
  const markup = (s) => s.split(/(<[^<>]*>)/).forEach((part, i) => {
    const placed = i % 2 === 1 && PLACED.test(part), joins = placed && keepsLine(part);
    out[0] += i % 2 ? keep(part, placed ? " " : "") : decode(part);
    out[1] += i % 2 ? keep(part, placed && !joins ? " " : "") : decode(part);
  });
  for (let at = value.indexOf("<![CDATA["); at >= 0; at = value.indexOf("<![CDATA[", last)) {
    const end = value.indexOf("]]>", at + 9);
    if (end < 0) break;
    markup(value.slice(last, at));
    for (const i of [0, 1]) out[i] += value.slice(at + 9, end);
    last = end + 3;
  }
  markup(value.slice(last));
  return out;
}

/** The visible blocks of a file, by its extension: SVG, or Markdown (MDX with .mdx). */
export function extractBlocks(file, text) {
  const src = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  return /\.svg$/i.test(file) ? extractSvg(file, src) : extractMarkdown(file, src, { mdx: /\.mdx$/i.test(file) });
}
