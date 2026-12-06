// Where text names a web address, and the hosts in each one, read the way the WHATWG URL parser reads them: the plain
// .mjs port of the pack's `check:domains` reader (stacks/tanstack-start/scripts/domains/addresses.ts, escapes.ts and
// host-part.ts, #872) for the exfil check's `host` family (#1482). Every search is linear: no pattern has nested or
// overlapping repeats, the end of an address is found with cached searches that only move forward, and at most 256
// characters are read for one host. Anything encoded inside an address is unreadable, never decoded (decision 872-1).

// ---- Encodings (escapes.ts) ----
const ESCAPE = /\\(?:x([0-9a-f]{2})|u([0-9a-f]{4})|u\{([0-9a-f]{1,6})\}|([0-7]{1,3})|([^]))/iy;
/** What is still host to the parser after an escape: a name character or a user-name `@`. */
const NAME = /[\w.%@-]|\P{ASCII}/u;
const BREAKS = /[\t\n\r]+/y;
const END = /['"`<>/?#]|\\\\/;
const BLANK = /[ \f\v]/;
const AT_SOURCE = String.raw`@|\\(?:x40|u0040|u\{0*40\}|0?100(?![0-7]))|&(?:#0*64(?!\d)|#x0*40(?![0-9a-f])|commat)`;
const AT = new RegExp(AT_SOURCE, "i");
const AT_HERE = new RegExp(AT_SOURCE, "iy");
// Regex class escapes, and `\/`: a regex reads them, they hide no host.
const CLASS_ESCAPES = "wWdDsSbB.-/";
// Escaped regex operators: as string escapes most read as characters the parser keeps, so one before more name hides a host.
const OPERATOR_ESCAPES = "()*+?|^${}";
const STOP = "/?#\r\n<>";
const QUOTES = "'\"`";
const BLANKS = " \t\f\v";
/** A slash written as a character reference (`;` optional for a number) or a string escape. */
const CODED_SLASH = /&#0*47(?!\d);?|&#x0*2f(?![0-9a-f]);?|&sol;|\\x2f|\\u002f|\\u\{0*2f\}|\\0?57(?![0-7])/gi;
const SLASH_TOKEN = new RegExp(`${CODED_SLASH.source}|[/\\\\]`, "iy");
const isHex2 = (text, i) => /^[0-9a-f]{2}$/i.test(text.slice(i, i + 2));
const isReference = (text, i) => text[i] === "&" && /[#a-z]/i.test(text[i + 1] ?? "");

/** True when the escape at `i` is one a JS string reads as a blank or a control character (`\n`, `\x07`, `\0`). */
function controlEscape(text, i) {
  ESCAPE.lastIndex = i;
  const m = ESCAPE.exec(text);
  if (!m) return false;
  const [, hex, unit, point, octal, one = ""] = m;
  if (one) return "ntrfv".includes(one) || (one === "0" && !/\d/.test(text[i + 2] ?? ""));
  const code = octal ? parseInt(octal, 8) : parseInt(hex ?? unit ?? point ?? "", 16);
  return code <= 0x20 || code === 0x7f;
}

/** The text from `i` to the end of the authority, trailing blanks dropped; at most 256 characters. */
function authority(text, i) {
  const rest = text.slice(i, i + 256);
  const cut = rest.slice(1).search(END) + 1;
  let part = cut === 0 ? rest : rest.slice(0, cut);
  while (" \t\n\r\f\v".includes(part.at(-1) ?? "x")) part = part.slice(0, -1);
  return part;
}

/** True when the blank or control escape at `i` hides a host: more name follows with no blank before the authority
 * ends (`\tevil.com`), or an `@` follows. Not `\nThen sign in`: the parser refuses a host with a blank. */
function controlHides(text, i) {
  const part = authority(text, i);
  let p = i;
  for (let n = 0; n < 16 && !NAME.test(text[p] ?? ""); n++) {
    BREAKS.lastIndex = ESCAPE.lastIndex = p;
    if (BREAKS.test(text)) p = BREAKS.lastIndex;
    else if (text[p] !== "\\" || "/\\".includes(text[p + 1] ?? "/") || !ESCAPE.test(text)) return AT.test(part);
    else p = ESCAPE.lastIndex;
  }
  const blank = part.search(BLANK);
  return blank === -1 || AT.test(part.slice(blank));
}

const CLASS = /\[(?:[^\\[\]\r\n]|\\[wWdDsSbB.\-/()*+?|^${}]){0,254}\]/y;

/** Where the regex class that opens at `i` closes, or `i` when it is not one. */
function classEnd(text, i, quote) {
  CLASS.lastIndex = i;
  const found = CLASS.exec(text)?.[0] ?? "";
  if (!found || (quote && found.includes(quote)) || /&[#a-z]|%[0-9a-f]{2}|^[^/?#]*@/i.test(found)) return i;
  return i + found.length - 1;
}

/** What the backslash at `i` means: `true` it hides a host, `false` the address ends, or how many characters to skip. */
function backslash(text, i, escapes) {
  const next = text[i + 1] ?? "/";
  if ("/\\".includes(next)) return false;
  if (OPERATOR_ESCAPES.includes(next)) return escapes && NAME.test(text[i + 2] ?? "") ? true : 1;
  if (!escapes) return false;
  if (!CLASS_ESCAPES.includes(next)) return !controlEscape(text, i) || controlHides(text, i);
  return next !== "." && NAME.test(text[i + 2] ?? "") ? true : 1; // `\d.evil.com` in a JS string is `d.evil.com`.
}

const hidesAt = (text, i, readerEnd) => (text[i] === "@" && i >= readerEnd) || isReference(text, i) || (text[i] === "%" && isHex2(text, i + 1));
const ends = (c, quote) => STOP.includes(c) || (quote ? c === quote : QUOTES.includes(c) || BLANKS.includes(c));

/** True when the address from `start` holds an encoding: a string escape other than a regex one, a character
 * reference or a percent escape, past any closed regex class; or an `@` the host reader did not see. */
function encoded(text, start, readerEnd, { quote, escapes }) {
  let blank = false;
  for (let i = start; i < Math.min(text.length, start + 256); i++) {
    const c = text.charAt(i);
    if (ends(c, quote)) return false;
    if (BLANKS.includes(c)) blank = true;
    else if (blank) {
      AT_HERE.lastIndex = i;
      if (c === "@" && i < readerEnd) blank = false;
      else if (AT_HERE.test(text)) return true;
    } else if (c === "[") i = classEnd(text, i, quote);
    else if (c === "\\") {
      const step = backslash(text, i, escapes);
      if (typeof step === "boolean") return step;
      i += step;
    } else if (hidesAt(text, i, readerEnd)) return true;
  }
  return false;
}

/** The run of slashes from `p` (as written, escaped or coded): where it ends and how many it holds. */
function slashRun(text, p) {
  let end = p, count = 0;
  for (SLASH_TOKEN.lastIndex = end; SLASH_TOKEN.test(text); SLASH_TOKEN.lastIndex = end) {
    end = SLASH_TOKEN.lastIndex;
    count++;
  }
  return { end, count };
}

const CODED = String.raw`&#\d{1,7};?|&#x[0-9a-f]{1,6};?|&[a-z][a-z0-9]{1,31};|\\(?:x[0-9a-f]{2}|u[0-9a-f]{4}|u\{[0-9a-f]{1,6}\}|[0-7]{1,3})`;
const CODED_WORD = new RegExp(String.raw`(?<![a-z0-9+.\-])[a-z]*(?:(?:${CODED})[a-z]*)+`, "gi");
const PART = new RegExp(String.raw`[a-z]|${CODED}`, "giy");
const WEB_NAMES = ["http", "https", "ws", "wss", "ftp", "ftps", "sftp"];
const CODED_COLON = /^(?:&#0*58;?|&#x0*3a;?|&colon;|\\x3a|\\u003a|\\u\{0*3a\}|\\0?72)$/i;

/** Where the colon of a coded web scheme ends (each coded character standing for any one letter), or -1. */
function codedScheme(text, index, word) {
  const parts = word.match(PART) ?? [];
  const after = index + word.length;
  const colonCoded = text[after] !== ":";
  if (colonCoded && !CODED_COLON.test(parts.at(-1) ?? "")) return -1;
  const name = colonCoded ? parts.slice(0, -1) : parts;
  const fits = WEB_NAMES.some((s) => s.length === name.length && name.every((p, k) => p.length > 1 || p.toLowerCase() === s[k]));
  return fits ? after + (colonCoded ? 0 : 1) : -1;
}

// ---- Addresses (addresses.ts) ----
const MAX_HOST = 255;
const SCHEME = /(?<![a-z0-9+.-])[a-z][a-z0-9+.-]*:/gi;
const WEB = /^(?:https?|wss?|ftps?|sftp)$/;
const ESCAPE_LETTERS = /^(?:[ntrfv0]|x[0-9a-f]{2}|u[0-9a-f]{4})/;
const SLASHES = /[/\\]{2,}/g;
const HARD = /[/?#\r\n]|\\(?!\.)/g;
const UNQUOTED_END = /[ \t\n\r\f\v'"`<>]/g;
const OPENERS = "'\"`(=,;";
const HEX = /^[0-9a-f]+$/i;

/** The next match of `pattern` at or after a position, cached so that asking in order costs one pass. */
function finder(text, pattern) {
  const re = new RegExp(pattern.source, pattern.flags);
  let asked = Infinity, found = text.length;
  return (from) => {
    if (from >= asked && found >= from) return found;
    re.lastIndex = from;
    found = re.exec(text)?.index ?? text.length;
    asked = from;
    return found;
  };
}

const isBlank = (c) => c !== undefined && c <= " " && c !== "\n" && c !== "\r";
const hexAt = (text, from, length) => from >= 0 && HEX.test(text.slice(from, from + length));

/** Going back from `i`, the first character that is not a blank or a string escape. */
function before(text, i) {
  let p = i;
  while (p >= 0) {
    const c = text[p] ?? "";
    if (isBlank(c)) p--;
    else if (text[p - 1] === "\\" && "ntrfv0".includes(c)) p -= 2;
    else if (text[p - 3] === "\\" && text[p - 2] === "x" && hexAt(text, p - 1, 2)) p -= 4;
    else if (text[p - 5] === "\\" && text[p - 4] === "u" && hexAt(text, p - 3, 4)) p -= 6;
    else return c;
  }
  return "";
}

const quoteOf = (c) => (c && QUOTES.includes(c) ? c : undefined);

/** Reads the host part of the address whose authority starts at `start`: { host, tooLong, joined }. */
function hostReader(text) {
  const hard = finder(text, HARD), unquoted = finder(text, UNQUOTED_END), blank = finder(text, /[ \t\n\r\f\v]/g), at = finder(text, /@/g);
  const quoted = new Map([...QUOTES].map((q) => [q, finder(text, new RegExp(q, "g"))]));
  return (start, quote, regex = false) => {
    const close = quote ? quoted.get(quote) : unquoted;
    const end = Math.min(hard(start), close(start));
    let from = start;
    let to = quote ? Math.min(end, blank(start)) : end;
    if (at(start) < end) {
      from = afterLastAt(text, start, end);
      const blankAt = from === -1 ? -1 : text.slice(from, end).search(/[ \t\n\r\f\v]/);
      to = blankAt === -1 ? end : from + blankAt;
    }
    if (from === -1 || to - from > MAX_HOST) return { host: text.slice(start, start + MAX_HOST + 1), tooLong: true, joined: false };
    const host = text.slice(from, to);
    const escapes = !regex || hasDomainDot(host.replaceAll("\\.", ".")) || /^\[[0-9a-f.]*:[0-9a-f:.]*$/i.test(host);
    const joined = encoded(text, start, end, { quote, escapes }) || (quote !== undefined && !/['"`()]/.test(host) && joins(text, to));
    return { host, tooLong: false, joined };
  };
}

function afterLastAt(text, start, end) {
  for (let i = end - 1; i >= Math.max(start, end - MAX_HOST - 2); i--) if (text[i] === "@") return i + 1;
  return -1;
}

/** True when a tab or line end at `i` is followed by more name: the parser drops them inside a URL. */
function joins(text, i) {
  let p = i;
  while (text[p] === "\t" || text[p] === "\n" || text[p] === "\r") p++;
  return p > i && p < text.length && !/[ \t\n\r\f\v'"`<>/?#\\]/.test(text[p] ?? "");
}

/** Where the authority of a scheme address starts, or undefined when the parser reads no host. */
function afterScheme(text, m) {
  const name = m[0].slice(0, -1).toLowerCase();
  const web = WEB.test(name) || (text[m.index - 1] === "\\" && WEB.test(name.replace(ESCAPE_LETTERS, "")));
  const run = m.index + m[0].length;
  let i = run;
  while (text[i] === "/" || text[i] === "\\") i++;
  if (web) return i;
  const slashes = text.slice(run, i);
  return slashes === "//" || slashes === "\\/\\/" ? i : undefined;
}

/** Every web address in `text`: { index, relative, loose, host, tooLong, joined }. */
export function* addresses(text) {
  const read = hostReader(text);
  for (const m of text.matchAll(SCHEME)) {
    const start = afterScheme(text, m);
    if (start === undefined) continue;
    const escaped = text[m.index - 1] === "\\";
    const quote = quoteOf(before(text, m.index - (escaped ? 2 : 1)));
    yield { index: m.index, relative: false, loose: false, ...read(start, quote) };
  }
  for (const m of text.matchAll(SLASHES)) {
    const opener = before(text, m.index - 1);
    if (!opener || !OPENERS.includes(opener)) continue;
    const quote = quoteOf(opener);
    if (!quote && m[0].startsWith("/\\/")) continue;
    const regex = !quote && m[0].startsWith("/\\");
    yield { index: m.index, relative: true, loose: !quote, ...read(m.index + m[0].length, quote, regex) };
  }
  for (const m of text.matchAll(CODED_WORD)) {
    const after = codedScheme(text, m.index, m[0]);
    const next = text[after] ?? "";
    if (after === -1 || !(/[/\\&]/.test(next) || NAME.test(next))) continue;
    const start = slashRun(text, after).end;
    const colonCoded = text[m.index + m[0].length] !== ":";
    if (colonCoded && m[0].endsWith(";") && /^[/\\]{2,}$/.test(text.slice(after, start))) continue;
    yield { index: m.index, relative: false, loose: false, ...read(start, quoteOf(before(text, m.index - 1))), joined: true };
  }
  let done = -1;
  for (const m of text.matchAll(CODED_SLASH)) {
    if (m.index < done) continue;
    let start = m.index;
    while (text[start - 1] === "/" || text[start - 1] === "\\") start--;
    const run = slashRun(text, start);
    done = run.end;
    const opener = before(text, start - 1);
    if (run.count < 2 || !opener || !OPENERS.includes(opener) || !NAME.test(text[run.end] ?? "")) continue;
    yield { index: start, relative: true, loose: false, ...read(run.end, quoteOf(opener)), joined: true };
  }
}

// ---- Host parts (host-part.ts) ----
const SEPARATORS = ",;|()'\"`";
/** A dot with a name character on each side: the shape of a domain. */
export const hasDomainDot = (text) => /[^.]\.[^.]/.test(text);

/** The host the URL parser reads, brackets and trailing dots dropped; undefined when it throws. */
export function parse(name) {
  try {
    let host = new URL(`https://${name}`).hostname;
    if (host.startsWith("[")) host = host.slice(1, -1);
    while (host.endsWith(".")) host = host.slice(0, -1);
    return host || undefined;
  } catch {
    return undefined; // The parser refuses it: the caller reports an unreadable host.
  }
}

function startsWord(h, i) {
  const next = h[i + 1] ?? "";
  if (h[i] === "$") return /\w/.test(next);
  return h[i] === ":" && (i === 0 || h[i - 1] === ".") && /[a-z_]/i.test(next);
}

/** Where a placeholder that starts at `i` ends (`i` when none does): `${x}`, `{x}`, `<x>`, `$X`, `:name`. */
function placeholderEnd(h, i) {
  const c = h[i];
  if (c === "{" || c === "<" || (c === "$" && h[i + 1] === "{")) {
    const close = h.indexOf(c === "<" ? ">" : "}", i);
    return close === -1 ? h.length : close + 1;
  }
  if (!startsWord(h, i)) return i;
  let j = i + 1;
  while (/\w/.test(h[j] ?? "")) j++;
  return j;
}

/** The host part cut at separators into pieces, each the fixed text around its placeholders. */
function pieces(h) {
  const out = [[]];
  let fixed = "", i = 0;
  while (i < h.length) {
    const end = placeholderEnd(h, i);
    const piece = out[out.length - 1];
    if (end > i || SEPARATORS.includes(h[i])) {
      piece.push(fixed);
      fixed = "";
      if (end === i) out.push([]);
      i = Math.max(end, i + 1);
    } else fixed += h[i++];
  }
  out[out.length - 1].push(fixed);
  return out;
}

const named = (host, dynamic = false, hidden = false) => ({ host, dynamic, hidden });
const junk = (host) => !host.includes(".") && !host.includes(":") && /[^a-z0-9_-]/.test(host);

function bracketed(h) {
  const close = h.indexOf("]");
  if (close === -1) return [];
  const inside = h.slice(1, close);
  const next = h[close + 1];
  if (inside.includes(":") && /^[0-9a-f:.]+$/i.test(inside)) {
    const host = next === undefined || next === ":" ? parse(h.slice(0, close + 1)) : undefined;
    return host ? [named(host)] : "unreadable";
  }
  return next === undefined || next === ":" || !/[\w.%-]|\P{ASCII}/u.test(next) ? [] : "unreadable";
}

/** A host with no placeholder. A port that is not a number makes the parser throw: both sides are judged. */
function fixedHost(text) {
  let name = text;
  while (name.startsWith(".")) name = name.slice(1);
  if (!name) return [];
  if (name.startsWith("[")) return bracketed(name);
  const host = parse(name);
  if (host) return junk(host) ? [] : [named(host)];
  const colon = name.indexOf(":");
  const head = colon === -1 ? undefined : parse(name.slice(0, colon));
  const rest = name.slice(colon + 1);
  const after = hasDomainDot(rest) ? parse(rest) : "";
  if (!head || after === undefined) return "unreadable";
  return [named(head, false, true), ...(after ? [named(after, false, true)] : [])];
}

function head(text) {
  const colon = text.indexOf(":");
  const name = colon === -1 ? text : text.slice(0, colon);
  if (!name || (colon === -1 && (!name.includes(".") || name.endsWith(".") || name.endsWith("-")))) return [];
  return fixedHost(name);
}

function tail(text) {
  const colon = text.indexOf(":");
  let name = (colon === -1 ? text : text.slice(0, colon)).toLowerCase();
  while (name.endsWith(".")) name = name.slice(0, -1);
  if (!name.includes(".")) return [];
  return /^[a-z0-9.*_-]+$/.test(name) ? [named(name, true)] : "unreadable";
}

/** The hosts in one host part, [{ host, dynamic, hidden }], or "unreadable"; none when built at run time. */
export function readHost(part) {
  const found = [];
  for (const [i, piece] of pieces(part.replaceAll("\\.", ".")).entries()) {
    const [first = "", ...after] = piece;
    if (i > 0 && !piece.some(hasDomainDot)) continue;
    const read = after.length ? [head(first), ...after.map(tail)] : [fixedHost(first)];
    for (const r of read) {
      if (r === "unreadable") return r;
      found.push(...r);
    }
  }
  return found;
}
