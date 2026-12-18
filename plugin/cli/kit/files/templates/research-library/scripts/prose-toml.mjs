// A small TOML reader for check-prose.mjs (#1112): enough for a voice file and docs/terms.toml, with no dependency.
// Tables, arrays of tables, dotted keys, strings (multi-line too), numbers, booleans, dates as text, arrays and
// inline tables. Anything else throws a TomlError with the line, so a malformed file is refused, never half-read.

/** A parse error: the message names the line. */
export class TomlError extends Error {}

const ESCAPES = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", '"': '"', "\\": "\\" };
const BARE = /[A-Za-z0-9_-]/;
const DATE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?/;
const NUMBER = /^[+-]?(?:inf|nan|0x[0-9A-Fa-f_]+|0o[0-7_]+|0b[01_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d[\d_]*)?)/;

class Reader {
  constructor(text) {
    this.text = text;
    this.pos = 0;
  }
  get ch() {
    return this.text[this.pos];
  }
  starts(s) {
    return this.text.startsWith(s, this.pos);
  }
  fail(message) {
    const line = this.text.slice(0, this.pos).split("\n").length;
    throw new TomlError(`line ${line}: ${message}`);
  }
  // Spaces and tabs; with lines, also newlines and comments (inside arrays and between statements).
  skip(lines = false) {
    for (;;) {
      if (this.ch === " " || this.ch === "\t" || (lines && (this.ch === "\n" || this.ch === "\r"))) this.pos++;
      else if (this.ch === "#" && lines) while (this.pos < this.text.length && this.ch !== "\n") this.pos++;
      else return;
    }
  }
  // A multiline closing delimiter can be preceded by up to two quotes that belong to the value.
  closeString(end) {
    this.pos += end.length;
    let trailing = "";
    if (end.length === 3) {
      while (trailing.length < 2 && this.ch === end[0]) {
        trailing += this.ch;
        this.pos++;
      }
    }
    return trailing;
  }
  endOfLine() {
    this.skip();
    if (this.ch === "#") while (this.pos < this.text.length && this.ch !== "\n") this.pos++;
    if (this.starts("\r\n")) this.pos += 2;
    else if (this.ch === "\n") this.pos++;
    else if (this.pos < this.text.length) this.fail("unexpected text after a value");
  }
}

function basicString(r, multi) {
  const end = multi ? '"""' : '"';
  let out = "";
  r.pos += end.length;
  if (multi && r.starts("\n")) r.pos++;
  else if (multi && r.starts("\r\n")) r.pos += 2;
  while (!r.starts(end)) {
    if (r.pos >= r.text.length || (!multi && r.ch === "\n")) r.fail("unterminated string");
    if (r.ch !== "\\") {
      out += r.ch;
      r.pos++;
      continue;
    }
    const m = /^\\(u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8}|[btnfr"\\]|[ \t]*\r?\n[\s]*)/.exec(r.text.slice(r.pos));
    if (!m) r.fail("bad escape in a string");
    if (m[1].length > 1 && /^[uU]/.test(m[1])) out += String.fromCodePoint(parseInt(m[1].slice(1), 16));
    else if (m[1] in ESCAPES) out += ESCAPES[m[1]];
    else if (!multi) r.fail("bad escape in a string");
    r.pos += m[0].length;
  }
  return out + r.closeString(end);
}

function literalString(r, multi) {
  const end = multi ? "'''" : "'";
  r.pos += end.length;
  if (multi && r.starts("\n")) r.pos++;
  else if (multi && r.starts("\r\n")) r.pos += 2;
  const close = r.text.indexOf(end, r.pos);
  const value = close < 0 ? null : r.text.slice(r.pos, close);
  if (value === null || (!multi && value.includes("\n"))) r.fail("unterminated string");
  r.pos = close;
  return value + r.closeString(end);
}

// Keys that reach an object's prototype (#2306): the walks below would write through them to Object.prototype.
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

// Every key path (header, dotted key, inline table) comes through here, so this is where an unsafe part is refused.
function key(r) {
  const parts = [];
  for (;;) {
    r.skip();
    if (r.ch === '"') parts.push(basicString(r, false));
    else if (r.ch === "'") parts.push(literalString(r, false));
    else {
      const start = r.pos;
      while (r.pos < r.text.length && BARE.test(r.ch)) r.pos++;
      if (start === r.pos) r.fail("expected a key");
      parts.push(r.text.slice(start, r.pos));
    }
    if (UNSAFE_KEYS.has(parts.at(-1))) r.fail(`"${parts.at(-1)}" is not allowed as a key because it could change Object.prototype`);
    r.skip();
    if (r.ch !== ".") return parts;
    r.pos++;
  }
}

function array(r) {
  const out = [];
  r.pos++;
  for (;;) {
    r.skip(true);
    if (r.ch === "]") return r.pos++, out;
    out.push(value(r));
    r.skip(true);
    if (r.ch === ",") r.pos++;
    else if (r.ch !== "]") r.fail("expected , or ] in an array");
  }
}

function inlineTable(r) {
  const out = {};
  r.pos++;
  r.skip();
  if (r.ch === "}") return r.pos++, out;
  for (;;) {
    const path = key(r);
    if (r.ch !== "=") r.fail("expected = in an inline table");
    r.pos++;
    r.skip();
    assign(r, out, path, value(r));
    r.skip();
    if (r.ch === "}") return r.pos++, out;
    if (r.ch !== ",") r.fail("expected , or } in an inline table");
    r.pos++;
  }
}

function value(r) {
  if (r.starts('"""')) return basicString(r, true);
  if (r.starts("'''")) return literalString(r, true);
  if (r.ch === '"') return basicString(r, false);
  if (r.ch === "'") return literalString(r, false);
  if (r.ch === "[") return array(r);
  if (r.ch === "{") return inlineTable(r);
  const rest = r.text.slice(r.pos);
  const word = /^(true|false)(?![A-Za-z0-9_-])/.exec(rest);
  if (word) return (r.pos += word[0].length), word[1] === "true";
  const date = DATE.exec(rest);
  if (date) return (r.pos += date[0].length), date[0];
  const number = NUMBER.exec(rest);
  if (!number) r.fail("expected a value");
  r.pos += number[0].length;
  const n = Number(number[0].replace(/_/g, "").replace(/^([+-]?)inf$/, "$1Infinity").replace(/^[+-]?nan$/, "NaN"));
  return n;
}

const isTable = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// Sets path (a list of keys) under table, making tables on the way. A key set twice is an error.
function assign(r, table, path, v) {
  let t = table;
  for (const part of path.slice(0, -1)) {
    if (!(part in t)) t[part] = {};
    if (!isTable(t[part])) r.fail(`"${part}" is not a table`);
    t = t[part];
  }
  const last = path.at(-1);
  if (Object.hasOwn(t, last)) r.fail(`"${path.join(".")}" is set twice`);
  t[last] = v;
}

// The table a [header] or [[header]] opens.
function header(r, root) {
  const many = r.starts("[[");
  r.pos += many ? 2 : 1;
  const path = key(r);
  if (!r.starts(many ? "]]" : "]")) r.fail("expected ] to close a table header");
  r.pos += many ? 2 : 1;
  let t = root;
  for (const part of path.slice(0, -1)) {
    if (!(part in t)) t[part] = {};
    t = Array.isArray(t[part]) ? t[part].at(-1) : t[part];
    if (!isTable(t)) r.fail(`"${part}" is not a table`);
  }
  const last = path.at(-1);
  if (many) {
    if (!(last in t)) t[last] = [];
    if (!Array.isArray(t[last])) r.fail(`"${path.join(".")}" is not an array of tables`);
    t[last].push({});
    return t[last].at(-1);
  }
  if (!(last in t)) t[last] = {};
  if (!isTable(t[last])) r.fail(`"${path.join(".")}" is not a table`);
  return t[last];
}

/** The TOML text as a plain object. Throws TomlError, with the line, on anything it can't read. */
export function parseToml(text) {
  const r = new Reader(text.replace(/^\uFEFF/, ""));
  const root = {};
  let table = root;
  for (;;) {
    r.skip(true);
    if (r.pos >= r.text.length) return root;
    if (r.ch === "[") table = header(r, root);
    else {
      const path = key(r);
      if (r.ch !== "=") r.fail("expected =");
      r.pos++;
      r.skip();
      assign(r, table, path, value(r));
    }
    r.endOfLine();
  }
}
