// Where a file's text names a web address, and the host part of each one (the authority after any user name), read
// the way the WHATWG URL parser (a browser, fetch) reads it (`pnpm check:domains`, #872). Every search is linear: no
// pattern has nested or overlapping repeats, the end of an address is found with cached searches that only move
// forward, and at most 256 characters are read for one host.
import { CODED_SCHEME, CODED_SLASH, entityIn, escapeHides, NAME, slashRun } from './escapes.ts'

/** DNS allows 253 characters in a name: a longer host part is not read, and the check reports it. */
const MAX_HOST = 255

/** A scheme and its colon with no scheme character just before it: `https:`, `postgres:`, `git+ssh:`. */
const SCHEME = /(?<![a-z0-9+.-])[a-z][a-z0-9+.-]*:/gi
/** Schemes the parser reads a host after, whatever slashes and backslashes follow, or none (and sftp, ftps). */
const WEB = /^(?:https?|wss?|ftps?|sftp)$/
/** The letters of a string escape that ran into the scheme name: `\nhttps:`, `\x20https:`, ` https:`. */
const ESCAPE_LETTERS = /^(?:[ntrfv0]|x[0-9a-f]{2}|u[0-9a-f]{4})/
/** Two or more slashes or backslashes: where a protocol-relative address starts. */
const SLASHES = /[/\\]{2,}/g
/** Where the parser ends an authority: a slash, `?`, `#`, a line end, or a backslash that is not `\.` (a regex dot). */
const HARD = /[/?#\r\n]|\\(?!\.)/g
/** Outside a string, a blank, a quote or an angle bracket ends an address too (HTML text, an unquoted attribute).
 * Blanks here are ASCII only: a file is read as bytes, and 0xA0 is inside many UTF-8 letters (#872). */
const UNQUOTED_END = /[ \t\n\r\f\v'"`<>]/g
const QUOTES = `'"\``
/** What may open a protocol-relative address: a string, an attribute value, `url(`, and after `,` or `;` a later
 * `srcset` candidate or a meta refresh `content="0;//host"` (#872). */
const OPENERS = `'"\`(=,;`
const HEX = /^[0-9a-f]+$/i

export interface Address {
  /** Where the address starts in the text. */
  index: number
  /** A protocol-relative address (`//host`), counted only when its host looks like a domain or an IP. */
  relative: boolean
  /** Opened by `(`, `=`, `,` or `;` outside a string (`url(//host)`, `src=//host`), where a regex can start too. */
  loose: boolean
  /** The host part, user name dropped; when `tooLong`, only its first 256 characters, never printed. */
  host: string
  tooLong: boolean
  /** Inside a string, the host ends at a tab or line end the parser would drop, and more name follows it; or it ends
   * at a string escape with more name after it (`\x40evil.com`, `\tevil.com`), which a JS string reads first (#872). */
  joined: boolean
}

/** The next match of `pattern` at or after a position (or the text's length), cached so that asking in order costs
 * one pass over the text. */
function finder(text: string, pattern: RegExp): (from: number) => number {
  const re = new RegExp(pattern.source, pattern.flags)
  let asked = Infinity
  let found = text.length
  return (from) => {
    if (from >= asked && found >= from) return found
    re.lastIndex = from
    found = re.exec(text)?.index ?? text.length
    asked = from
    return found
  }
}

const isBlank = (c: string | undefined) => c !== undefined && c <= ' ' && c !== '\n' && c !== '\r'
const hexAt = (text: string, from: number, length: number) =>
  from >= 0 && HEX.test(text.slice(from, from + length))

/** Going back from `i`, the first character that is not a blank or a string escape (`\n`, `\x20`, ` `). Linear
 * over a file: the blanks before one match are walked once, by that match. */
function before(text: string, i: number): string {
  let p = i
  while (p >= 0) {
    const c = text[p] ?? ''
    if (isBlank(c)) p--
    else if (text[p - 1] === '\\' && 'ntrfv0'.includes(c)) p -= 2
    else if (text[p - 3] === '\\' && text[p - 2] === 'x' && hexAt(text, p - 1, 2)) p -= 4
    else if (text[p - 5] === '\\' && text[p - 4] === 'u' && hexAt(text, p - 3, 4)) p -= 6
    else return c
  }
  return ''
}

const quoteOf = (c: string) => (c && QUOTES.includes(c) ? c : undefined)

/** Reads the host part of the address whose authority starts at `start`. */
function hostReader(
  text: string,
): (start: number, quote: string | undefined) => Omit<Address, 'index' | 'relative' | 'loose'> {
  const hard = finder(text, HARD)
  const unquoted = finder(text, UNQUOTED_END)
  const blank = finder(text, /[ \t\n\r\f\v]/g)
  const at = finder(text, /@/g)
  const quoted = new Map([...QUOTES].map((q) => [q, finder(text, new RegExp(q, 'g'))]))
  return (start, quote) => {
    const close = quote ? quoted.get(quote) : unquoted
    const end = Math.min(hard(start), close ? close(start) : text.length)
    let from = start
    let to = quote ? Math.min(end, blank(start)) : end
    if (at(start) < end) {
      // A user name: the host is after the last `@`, as the parser reads it, and blanks inside the user name are its.
      from = afterLastAt(text, start, end)
      const blankAt = from === -1 ? -1 : text.slice(from, end).search(/[ \t\n\r\f\v]/)
      to = blankAt === -1 ? end : from + blankAt
    }
    if (from === -1 || to - from > MAX_HOST)
      return { host: text.slice(start, start + MAX_HOST + 1), tooLong: true, joined: false }
    const host = text.slice(from, to)
    return { host, tooLong: false, joined: hides(text, host, { from, to, end }, quote) }
  }
}

/** True when the text hides more host than the host part shows: a backslash that ends it starts an escape a JS string
 * reads first, a character reference sits in it, or inside a string a tab or line end with more name follows it. */
function hides(
  text: string,
  host: string,
  at: { from: number; to: number; end: number },
  quote?: string,
): boolean {
  const open = host.startsWith('[') && !host.includes(']')
  if (at.to === at.end && text[at.end] === '\\' && escapeHides(text, at.end, open)) return true
  return (
    entityIn(text, at.from, at.to) || (quote !== undefined && !/['"`()]/.test(host) && joins(text, at.to))
  )
}

/** Just after the last `@` before `end`, looking back no farther than a host can be long; -1 when it is farther. */
function afterLastAt(text: string, start: number, end: number): number {
  for (let i = end - 1; i >= Math.max(start, end - MAX_HOST - 2); i--) if (text[i] === '@') return i + 1
  return -1
}

/** True when a tab or line end at `i` is followed by more name: the parser drops tabs and line ends inside a URL. */
function joins(text: string, i: number): boolean {
  let p = i
  while (text[p] === '\t' || text[p] === '\n' || text[p] === '\r') p++
  return p > i && p < text.length && !/[ \t\n\r\f\v'"`<>/?#\\]/.test(text[p] ?? '')
}

/** Where the authority of the scheme address matched by `m` starts, or `undefined` when the parser reads no host. */
function afterScheme(text: string, m: RegExpExecArray): number | undefined {
  const name = m[0].slice(0, -1).toLowerCase()
  const web = WEB.test(name) || (text[m.index - 1] === '\\' && WEB.test(name.replace(ESCAPE_LETTERS, '')))
  const run = m.index + m[0].length
  let i = run
  while (text[i] === '/' || text[i] === '\\') i++
  if (web) return i
  // Any other scheme names a host only after exactly two slashes (`postgres://db.example.com`), plain or JSON-escaped.
  const slashes = text.slice(run, i)
  return slashes === '//' || slashes === '\\/\\/' ? i : undefined
}

/** Every web address in `text`: a scheme address, then each protocol-relative one, each with its host part read. */
export function* addresses(text: string): Generator<Address> {
  const read = hostReader(text)
  for (const m of text.matchAll(SCHEME)) {
    const start = afterScheme(text, m)
    if (start === undefined) continue
    const escaped = text[m.index - 1] === '\\'
    const quote = quoteOf(before(text, m.index - (escaped ? 2 : 1)))
    yield { index: m.index, relative: false, loose: false, ...read(start, quote) }
  }
  for (const m of text.matchAll(SLASHES)) {
    // `\/` is one slash, escaped as JSON or a regex writes it.
    if (m[0] === '\\/') continue
    const opener = before(text, m.index - 1)
    if (!opener || !OPENERS.includes(opener)) continue
    const quote = quoteOf(opener)
    // `= /\/\/x/`, `(/\/\/x/` and `, /\/\/x/` open a regular expression, not an address.
    if (!quote && m[0].startsWith('/\\/')) continue
    yield { index: m.index, relative: true, loose: !quote, ...read(m.index + m[0].length, quote) }
  }
  yield* coded(text, read)
}

/** Addresses whose colon or slashes are a character reference or a string escape: an attribute or a JS string reads
 * them as plain ones. Not decoded: each is an unreadable host (fail closed). */
function* coded(text: string, read: ReturnType<typeof hostReader>): Generator<Address> {
  for (const m of text.matchAll(CODED_SCHEME)) {
    const after = m.index + m[0].length
    const start = slashRun(text, after).end
    // A reference ending in `;` before plain `//`: the `;` already opens it as a protocol-relative address.
    if (m[0].endsWith(';') && /^[/\\]{2,}$/.test(text.slice(after, start))) continue
    const quote = quoteOf(before(text, m.index - 1))
    yield { index: m.index, relative: false, loose: false, ...read(start, quote), joined: true }
  }
  let done = -1
  for (const m of text.matchAll(CODED_SLASH)) {
    if (m.index < done) continue
    let start = m.index
    while (text[start - 1] === '/' || text[start - 1] === '\\') start--
    const run = slashRun(text, start)
    done = run.end
    const opener = before(text, start - 1)
    if (run.count < 2 || !opener || !OPENERS.includes(opener) || !NAME.test(text[run.end] ?? '')) continue
    yield { index: start, relative: true, loose: false, ...read(run.end, quoteOf(opener)), joined: true }
  }
}
