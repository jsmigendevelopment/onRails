// Readers for check-outline.mjs (#1114): a post outline's front matter, and the opening lines of an assembled post.
// Both read each line once, so time grows with the length of the input. Anything the reader can't read for sure is
// reported, never guessed: a gate that guesses can pass a changed opener.

/** The four front matter fields the outline gate needs, in the order they are reported. */
export const FIELDS = ["research", "opener", "approved_by", "approved_revision"];

// A top-level key: plain, or quoted as YAML allows, then a colon and a space or the line's end. The s flag, so a line
// separator inside a value doesn't hide its key.
const KEY = /^(?:([A-Za-z_][\w-]*)|"([^"\\\n]*)"|'([^'\n]*)')[ \t]*:(?:[ \t](.*))?$/s;
const BLOCK = /^\|[+-]?$/;
const DOUBLE = /^"((?:[^"\\]|\\.)*)"$/s;
const SINGLE = /^'((?:[^']|'')*)'$/;
const ESCAPES = { '"': '"', "\\": "\\", n: "\n", t: "\t" };
// A value still holding the template's placeholder counts as missing.
const PLACEHOLDER = /^<[^<>\n]*>$|\{\{/;

/** The text with its byte order mark dropped and every line ending made "\n". */
export const normal = (text) => String(text).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");

/** The line without trailing spaces and tabs. A loop, not a regex: /[ \t]+$/ is quadratic on a long run of spaces. */
export function trimEnd(line) {
  let end = line.length;
  while (end > 0 && (line[end - 1] === " " || line[end - 1] === "\t")) end--;
  return line.slice(0, end);
}
/** Blank means only spaces and tabs: a line holding a no-break space or a hidden character is text. */
export const blank = (line) => trimEnd(line) === "";

// The value without a trailing comment (" #..."). indexOf, so a line full of " #" stays linear.
function uncomment(value) {
  for (let at = value.indexOf("#"); at !== -1; at = value.indexOf("#", at + 1)) {
    if (at === 0 || value[at - 1] === " " || value[at - 1] === "\t") return trimEnd(value.slice(0, at));
  }
  return trimEnd(value);
}

// A one-line scalar: plain, "double" or 'single' quoted. Anchors, aliases, tags, flow and folded forms are refused.
function scalar(raw) {
  const value = uncomment(raw);
  if (value.startsWith('"')) {
    const m = DOUBLE.exec(value);
    if (!m) return { error: "an unclosed or unknown quoted value" };
    let bad = false;
    const text = m[1].replace(/\\(.)/gs, (_, c) => (c in ESCAPES ? ESCAPES[c] : ((bad = true), "")));
    return bad ? { error: "an escape this reader doesn't know" } : { text };
  }
  if (value.startsWith("'")) {
    const m = SINGLE.exec(value);
    return m ? { text: m[1].replace(/''/g, "'") } : { error: "an unclosed quoted value" };
  }
  if (/^[>|&*!%@`[{]/.test(value)) return { error: "a YAML form this reader doesn't take (write a plain value or a | block)" };
  return { text: value };
}

// A | block's lines, without the indent its first line sets. A tab in the indent, or a line indented less, is refused.
function block(lines) {
  const first = lines.find((l) => !blank(l));
  if (first === undefined) return { text: "" };
  let indent = 0;
  while (first[indent] === " ") indent++;
  if (indent === 0) return { error: "a block line that isn't indented with spaces" };
  const out = [];
  for (const line of lines) {
    if (blank(line)) out.push("");
    else if (line.slice(0, indent) !== " ".repeat(indent)) return { error: "a line indented with a tab or less than the first" };
    else out.push(trimEnd(line.slice(indent)));
  }
  return { text: out.every((l) => l === "") ? "" : out.join("\n") };
}

// One key's value from its header and the lines under it.
function valueOf(raw, under) {
  const head = uncomment(raw ?? "").replace(/^[ \t]+/, "");
  if (BLOCK.test(head)) return block(under);
  if (under.some((l) => !blank(l))) return { error: "a value over several lines that isn't a | block" };
  return head === "" ? { text: "" } : scalar(head);
}

// The front matter's lines; null when the file doesn't open with one, and `open` when it never closes.
function frontLines(text) {
  const lines = normal(text).split("\n");
  if (trimEnd(lines[0]) !== "---") return { lines: null };
  const end = lines.findIndex((l, i) => i > 0 && (trimEnd(l) === "---" || trimEnd(l) === "..."));
  return end === -1 ? { lines: null, open: true } : { lines: lines.slice(1, end) };
}

// Each top-level key with its raw value and the lines under it. A comment line at the margin belongs to no key.
function keysOf(lines, problems) {
  const keys = [];
  for (const line of lines) {
    if (line.startsWith("#")) continue;
    const m = /^[ \t]/.test(line) || blank(line) ? null : KEY.exec(line);
    if (m) keys.push({ name: m[1] ?? m[2] ?? m[3], raw: m[4], under: [] });
    else if (keys.length) keys.at(-1).under.push(line);
    else if (!blank(line)) problems.push("unreadable: a front matter line before the first key");
  }
  return keys;
}

/**
 * The outline's four fields as text (empty when missing or still a placeholder), and the problems that block either
 * mode: a front matter that never closes, a field given twice, or a field this reader can't read for sure. `broken`
 * holds the fields with a problem.
 */
export function readOutline(text) {
  const values = Object.fromEntries(FIELDS.map((f) => [f, ""]));
  const problems = [];
  const broken = new Set();
  const front = frontLines(text);
  if (front.open) problems.push("unreadable: the outline's front matter never closes (add a --- line after it)");
  if (!front.lines) return { values, problems, broken };
  const seen = new Set();
  for (const key of keysOf(front.lines, problems).filter((k) => FIELDS.includes(k.name))) {
    if (seen.has(key.name)) {
      problems.push(`duplicate: ${key.name} is set twice (keep one)`);
      broken.add(key.name);
      continue;
    }
    seen.add(key.name);
    const value = valueOf(key.raw, key.under);
    if (value.error) {
      problems.push(`unreadable: ${key.name}, ${value.error}`);
      broken.add(key.name);
    } else values[key.name] = PLACEHOLDER.test(value.text.trim()) ? "" : value.text;
  }
  return { values, problems, broken };
}

/** The non-blank lines of a text, each without trailing spaces. */
export const textLines = (text) => normal(text).split("\n").filter((l) => !blank(l)).map(trimEnd);

// The index after a post's front matter (--- YAML or +++ TOML), 0 without one, or -1 when it never closes.
function afterFrontMatter(lines) {
  const fence = trimEnd(lines[0]);
  if (fence !== "---" && fence !== "+++") return 0;
  const end = lines.findIndex((l, i) => i > 0 && (trimEnd(l) === fence || (fence === "---" && trimEnd(l) === "...")));
  return end === -1 ? -1 : end + 1;
}

// The index after the MDX import and export statements and blank lines above the title. A statement runs on while
// its brackets are open, so a multi-line import is skipped whole.
function afterPreamble(lines, start) {
  let i = start;
  while (i < lines.length) {
    if (blank(lines[i])) i++;
    else if (/^(?:import|export)\b/.test(lines[i])) {
      let depth = 0;
      do {
        for (const ch of lines[i]) depth += "{[(".includes(ch) ? 1 : ")]}".includes(ch) ? -1 : 0;
        i++;
      } while (depth > 0 && i < lines.length);
    } else break;
  }
  return i;
}

/**
 * The first `count` non-blank body lines after the title, each as { line, text } without trailing spaces, or null when
 * the front matter never closes. The title is an ATX (# Title) or setext (Title over ===) first-level heading; a post
 * with none starts its opening on its first body line.
 */
export function postOpening(text, count) {
  const lines = normal(text).split("\n");
  const body = afterFrontMatter(lines);
  if (body === -1) return null;
  let i = afterPreamble(lines, body);
  if (i < lines.length && /^ {0,3}#(?:[ \t]|$)/.test(lines[i])) i++;
  else if (i + 1 < lines.length && /^ {0,3}=+[ \t]*$/.test(lines[i + 1])) i += 2;
  const out = [];
  for (; i < lines.length && out.length < count; i++) if (!blank(lines[i])) out.push({ line: i + 1, text: trimEnd(lines[i]) });
  return out;
}
