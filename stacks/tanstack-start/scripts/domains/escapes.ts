// Encodings inside an address (#872). A JS string evaluates an escape, and an attribute or a JSX string reads a
// character reference, before the URL parser sees the text, so the host the code reaches is not the text as written.
// The stance (decision 872-1): inside an address, anything encoded is unreadable; we don't decode.

/** One string escape: `\xHH`, `\uHHHH`, `\u{H}`, up to three octal digits, or one character. */
const ESCAPE = /\\(?:x([0-9a-f]{2})|u([0-9a-f]{4})|u\{([0-9a-f]{1,6})\}|([0-7]{1,3})|([^]))/iy
/** What is still host to the parser after an escape: a name character or a user-name `@`. */
export const NAME = /[\w.%@-]|\P{ASCII}/u
/** Tabs and line ends, which the parser drops: a run of them is one step. */
const BREAKS = /[\t\n\r]+/y
/** Where an authority ends however it is written. A blank does not: the parser refuses a host with one. */
const END = /['"`<>/?#]|\\\\/
/** An ASCII blank that is not a tab or line end (a file is read as bytes: 0xA0 is inside UTF-8 letters). */
const BLANK = /[ \f\v]/
/** An `@` as written, escaped or coded: the host is after it, even past a blank in the user name. */
const AT_SOURCE = String.raw`@|\\(?:x40|u0040|u\{0*40\}|0?100(?![0-7]))|&(?:#0*64(?!\d)|#x0*40(?![0-9a-f])|commat)`
const AT = new RegExp(AT_SOURCE, 'i')
const AT_HERE = new RegExp(AT_SOURCE, 'iy')
/** The letters of regex class escapes (`\w \W \d \D \s \S \b \B \. \-`), and `\/`: a regex reads them, they hide no host. */
const CLASS_ESCAPES = 'wWdDsSbB.-/'
/** Escaped regex operators (`\(`, `\+`, `\$`). As JS string escapes most read as characters the parser keeps in a
 * host (`api.goodhost.dev(.evil.com` is a subdomain of `evil.com`), so one followed by more name hides a host; with
 * nothing name-like after it (`\(/`, `\)`, a quote, the end) it is a regex's and hides none. `\[` and `\]` are not here
 * (IPv6). */
const OPERATOR_ESCAPES = '()*+?|^${}'
/** Where an address candidate ends: the parser's path, query and fragment, a line end, an angle bracket. */
const STOP = '/?#\r\n<>'
const QUOTES = `'"\``
const BLANKS = ' \t\f\v'
/** A slash written as a character reference (`;` optional for a number) or a string escape. */
export const CODED_SLASH =
  /&#0*47(?!\d);?|&#x0*2f(?![0-9a-f]);?|&sol;|\\x2f|\\u002f|\\u\{0*2f\}|\\0?57(?![0-7])/gi
/** A slash as written, escaped as JSON or a regex writes it, or coded. */
const SLASH_TOKEN = new RegExp(`${CODED_SLASH.source}|[/\\\\]`, 'iy')

const isHex2 = (text: string, i: number) => /^[0-9a-f]{2}$/i.test(text.slice(i, i + 2))
/** `&#`, `&#x` or `&name`: a character reference, with or without its `;`. */
const isReference = (text: string, i: number) => text[i] === '&' && /[#a-z]/i.test(text[i + 1] ?? '')

/** True when the escape at `i` is one a JS string reads as a blank or a control character (`\n`, `\x07`, `\0`). */
function controlEscape(text: string, i: number): boolean {
  ESCAPE.lastIndex = i
  const m = ESCAPE.exec(text)
  if (!m) return false
  const [, hex, unit, point, octal, one = ''] = m
  if (one) return 'ntrfv'.includes(one) || (one === '0' && !/\d/.test(text[i + 2] ?? ''))
  const code = octal ? parseInt(octal, 8) : parseInt(hex ?? unit ?? point ?? '', 16)
  return code <= 0x20 || code === 0x7f
}

/** The text from `i` to the end of the authority, trailing blanks dropped; at most 256 characters (fail closed). */
function authority(text: string, i: number): string {
  const rest = text.slice(i, i + 256)
  const cut = rest.slice(1).search(END) + 1
  let part = cut === 0 ? rest : rest.slice(0, cut)
  while (' \t\n\r\f\v'.includes(part.at(-1) ?? 'x')) part = part.slice(0, -1)
  return part
}

/** True when the blank or control escape at `i` hides a host: more name follows past escapes and breaks, with no blank
 * before the authority ends (`\tevil.com`), or an `@` follows (a user name). Not `\nThen sign in` or `\x07this page`:
 * the parser refuses a host with a blank, so nothing is sent. `\n"` and `\s+` end the host. */
function controlHides(text: string, i: number): boolean {
  const part = authority(text, i)
  let p = i
  for (let n = 0; n < 16 && !NAME.test(text[p] ?? ''); n++) {
    BREAKS.lastIndex = ESCAPE.lastIndex = p
    if (BREAKS.test(text)) p = BREAKS.lastIndex
    else if (text[p] !== '\\' || '/\\'.includes(text[p + 1] ?? '/') || !ESCAPE.test(text))
      return AT.test(part)
    else p = ESCAPE.lastIndex
  }
  const blank = part.search(BLANK)
  return blank === -1 || AT.test(part.slice(blank))
}

/** A regex class closed on its line: literal characters and regex escapes only, at most 256 characters. */
const CLASS = /\[(?:[^\\[\]\r\n]|\\[wWdDsSbB.\-/()*+?|^${}]){0,254}\]/y

/** Where the regex class that opens at `i` closes, or `i` when it is not one: no quote that ends the string, no
 * reference, no percent escape, and no `@` before its first slash (a user name). */
function classEnd(text: string, i: number, quote: string | undefined): number {
  CLASS.lastIndex = i
  const found = CLASS.exec(text)?.[0] ?? ''
  if (!found || (quote && found.includes(quote)) || /&[#a-z]|%[0-9a-f]{2}|^[^/?#]*@/i.test(found)) return i
  return i + found.length - 1
}

/** What the backslash at `i` means in an address: `true` it hides a host, `false` the address ends, or how many
 * characters more to step over (a regex escape). */
function backslash(text: string, i: number, escapes: boolean): boolean | number {
  const next = text[i + 1] ?? '/'
  if ('/\\'.includes(next)) return false
  if (OPERATOR_ESCAPES.includes(next)) return escapes && NAME.test(text[i + 2] ?? '') ? true : 1
  if (!escapes) return false
  if (!CLASS_ESCAPES.includes(next)) return !controlEscape(text, i) || controlHides(text, i)
  return next !== '.' && NAME.test(text[i + 2] ?? '') ? true : 1 // `\d.evil.com` in a JS string is `d.evil.com`.
}

/** True when the character at `i` hides a host: a reference, a percent escape, or an `@` the reader did not see. */
const hidesAt = (text: string, i: number, readerEnd: number) =>
  (text[i] === '@' && i >= readerEnd) || isReference(text, i) || (text[i] === '%' && isHex2(text, i + 1))

/** True when the character `c` ends an address: the path, query or fragment, a line end, an angle bracket, the quote
 * of its string, or outside a string any quote or blank. */
const ends = (c: string, quote: string | undefined) =>
  STOP.includes(c) || (quote ? c === quote : QUOTES.includes(c) || BLANKS.includes(c))

/** True when the address candidate from `start` holds an encoding: a string escape other than a regex one, a
 * character reference, or a percent escape, past any closed regex class (`[\w.-]+`); or an `@` the host reader did
 * not see (past `readerEnd`). After a blank inside a string, only an at-sign counts: the rest is a message. With
 * `escapes` false (a regex literal such as `= /\bword\(/`), a backslash ends the scan. */
export function encoded(
  text: string,
  start: number,
  readerEnd: number,
  { quote, escapes }: { quote: string | undefined; escapes: boolean },
): boolean {
  let blank = false
  for (let i = start; i < Math.min(text.length, start + 256); i++) {
    const c = text.charAt(i)
    if (ends(c, quote)) return false
    if (BLANKS.includes(c)) blank = true
    else if (blank) {
      AT_HERE.lastIndex = i
      if (c === '@' && i < readerEnd)
        blank = false // A user name with a blank: the host after it is read in full.
      else if (AT_HERE.test(text)) return true
    } else if (c === '[') i = classEnd(text, i, quote)
    else if (c === '\\') {
      const step = backslash(text, i, escapes)
      if (typeof step === 'boolean') return step
      i += step
    } else if (hidesAt(text, i, readerEnd)) return true
  }
  return false
}

/** The run of slashes from `p` (as written, escaped or coded): where it ends and how many slashes it holds. */
export function slashRun(text: string, p: number): { end: number; count: number } {
  let end = p
  let count = 0
  for (SLASH_TOKEN.lastIndex = end; SLASH_TOKEN.test(text); SLASH_TOKEN.lastIndex = end) {
    end = SLASH_TOKEN.lastIndex
    count++
  }
  return { end, count }
}

/** One coded character: a character reference (`;` optional for a number) or a string escape. */
const CODED = String.raw`&#\d{1,7};?|&#x[0-9a-f]{1,6};?|&[a-z][a-z0-9]{1,31};|\\(?:x[0-9a-f]{2}|u[0-9a-f]{4}|u\{[0-9a-f]{1,6}\}|[0-7]{1,3})`
/** A word of letters and coded characters, at least one coded: `http&#115;`, `ht&#116;ps`, `http\163`, `https&#58`. */
export const CODED_WORD = new RegExp(String.raw`(?<![a-z0-9+.\-])[a-z]*(?:(?:${CODED})[a-z]*)+`, 'gi')
const PART = new RegExp(String.raw`[a-z]|${CODED}`, 'giy')
const WEB_NAMES = ['http', 'https', 'ws', 'wss', 'ftp', 'ftps', 'sftp']
const CODED_COLON = /^(?:&#0*58;?|&#x0*3a;?|&colon;|\\x3a|\\u003a|\\u\{0*3a\}|\\0?72)$/i

/** Whether a coded word is a web scheme, each coded character standing for any one letter, with a colon as written
 * after it or coded as its last part. Returns where the colon ends, or -1. */
export function codedScheme(text: string, index: number, word: string): number {
  const parts = word.match(PART) ?? []
  const after = index + word.length
  const colonCoded = text[after] !== ':'
  if (colonCoded && !CODED_COLON.test(parts.at(-1) ?? '')) return -1
  const name = colonCoded ? parts.slice(0, -1) : parts
  const fits = WEB_NAMES.some(
    (s) => s.length === name.length && name.every((p, k) => p.length > 1 || p.toLowerCase() === s[k]),
  )
  return fits ? after + (colonCoded ? 0 : 1) : -1
}
