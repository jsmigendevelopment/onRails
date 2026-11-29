// String escapes and dropped characters inside a host part (#872): a JS string reads `\x40evil.com` as `@evil.com`
// and `\tevil.com` as a tab, and the URL parser drops tabs and line ends, so the host the code reaches is not the text
// before the backslash or the break. Every walk reads a bounded number of characters; a run of breaks is one step.

/** One string escape as a JS string reads it: `\xHH`, `\uHHHH`, `\u{H}`, up to three octal digits, or one character. */
const ESCAPE = /\\(?:x[0-9a-f]{2}|u[0-9a-f]{4}|u\{[0-9a-f]{1,6}\}|[0-7]{1,3}|[^])/iy
/** What is still part of a host to the URL parser when it follows an escape: a name character or a user-name `@`. */
const NAME = /[\w.%@-]|\P{ASCII}/u
/** Where an authority ends however it is written: a quote, an angle bracket, a slash, `?` or `#`. A blank does not:
 * the parser refuses a host with one, so a blank later on makes the whole address unreadable to it. */
const END = `'"\`<>/?#`
/** Tabs and line ends, which the parser drops: a run of them is skipped in one step. */
const BREAKS = /[\t\n\r]+/y
/** A run of text with no break, escape or end in it, read in one step. */
const PLAIN = /[^\t\n\r'"`<>/?#\\]{1,256}/y
const NAMED: Record<string, string> = { t: '\t', n: '\n', r: '\r', b: '\b', f: '\f', v: '\v' }
/** How much of a hidden host is read: a longer one is reported without reading the rest (fail closed). */
const WINDOW = 64

/** The match of a sticky `pattern` at `p`, or ''. */
function at(pattern: RegExp, text: string, p: number): string {
  pattern.lastIndex = p
  return pattern.exec(text)?.[0] ?? ''
}

/** True when the escapes from the backslash at `i` on, past any breaks, are followed by more host. `\/` and `\\` end
 * the host, and so does anything that is not a name (`\n"`, `\s+` at the end of a regex). A long chain fails closed. */
function escapeHides(text: string, i: number): boolean {
  let p = i
  for (let n = 0; n < 16; n++) {
    const breaks = at(BREAKS, text, p)
    if (breaks) p += breaks.length
    else if (text[p] !== '\\') return NAME.test(text[p] ?? '')
    else if (text[p + 1] === '/' || text[p + 1] === '\\') return false
    else p += at(ESCAPE, text, p).length || 1
  }
  return true
}

/** The character code a numeric escape body (`x40`, `u0040`, `u{40}`, `100`) names, else `undefined`. */
function codeOf(body: string): number | undefined {
  const kind = body[0]?.toLowerCase() ?? ''
  if (kind === 'x' && body.length === 3) return parseInt(body.slice(1), 16)
  if (kind === 'u' && body.length > 1) return parseInt(body.replace(/[u{}]/gi, ''), 16)
  return kind >= '0' && kind <= '7' ? parseInt(body, 8) : undefined
}

/** What one escape reads as in a JS string; a tab or line end is dropped, as the parser drops it. */
function unescape(e: string): string {
  const body = e.slice(1)
  const code = codeOf(body)
  if (code !== undefined && code > 0x10ffff) return ' ' // Not a character: a blank, which the parser refuses.
  const c = code === undefined ? (NAMED[body] ?? body) : String.fromCodePoint(code)
  return c === '\t' || c === '\n' || c === '\r' ? '' : c
}

/** The host from `i` as the parser gets it: breaks dropped, escapes read, up to the end of the authority (a `\/` or
 * `\\` ends it too). Longer than `limit` when it was cut there. */
export function unbroken(text: string, i: number, limit: number): string {
  let out = ''
  let p = i
  while (p < text.length && out.length <= limit) {
    const plain = at(PLAIN, text, p)
    const breaks = plain ? '' : at(BREAKS, text, p)
    if (plain || breaks) {
      out += plain.slice(0, limit + 1 - out.length)
      p += plain.length + breaks.length
    } else if (END.includes(text[p] ?? '') || '/\\'.includes(text[p + 1] ?? '/')) break
    else {
      const e = at(ESCAPE, text, p) || '\\'
      out += unescape(e)
      p += e.length
    }
  }
  return out
}

/** A blank or control character with more text after it: the parser refuses the host whatever comes later (a blank
 * at the very end of the address is trimmed by it). */
function blankInside(host: string): boolean {
  let blank = false
  for (const c of host) {
    if (c <= ' ') blank = true
    else if (blank) return true
  }
  return false
}

/** When the escapes at the backslash `end` (where the host part from `from` stops) hide more host, the host as a JS
 * string and the parser read it; `undefined` when they hide none, or when the result is no URL at all (`\x07this`,
 * `\nAlias URL: ...`: a control character or a blank), which no client can send. One cut short counts as hidden. */
export function hiddenHost(text: string, from: number, end: number): string | undefined {
  if (!escapeHides(text, end)) return undefined
  const host = unbroken(text, from, WINDOW)
  if (blankInside(host)) return undefined
  return host.length > WINDOW || URL.canParse(`https://${host}`) ? host : undefined
}
