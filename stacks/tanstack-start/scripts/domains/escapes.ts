// String escapes and HTML character references inside an address (#872): a JS string evaluates an escape, and
// an attribute or a JSX string reads a character reference, before the URL parser sees the text, so the host the code
// reaches is not the text as written. None is decoded here: each fails closed.

/** One string escape: `\xHH`, `\uHHHH`, `\u{H}`, up to three octal digits, or one character. */
const ESCAPE = /\\(?:x[0-9a-f]{2}|u[0-9a-f]{4}|u\{[0-9a-f]{1,6}\}|[0-7]{1,3}|[^])/iy
/** What is still host to the parser after an escape: a name character or a user-name `@`. */
export const NAME = /[\w.%@-]|\P{ASCII}/u
/** Tabs and line ends, which the parser drops: a run of them is one step. */
const BREAKS = /[\t\n\r]+/y
/** Where an authority ends however it is written. A blank does not: the parser refuses a host with one. */
const END = /['"`<>/?#]|\\\\/
/** An ASCII blank that is not a tab or line end (a file is read as bytes: 0xA0 is inside UTF-8 letters). */
const BLANK = /[ \f\v]/
/** An `@` as written or escaped: the host is after it, even past a blank in the user name. */
const AT = /@|\\(?:x40|u0040|u\{0*40\}|0?100)/i
/** An HTML character reference, which an attribute or a JSX string reads before the URL. */
const ENTITY = /&(?:#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});/iy
/** A slash written as a character reference or a string escape. */
export const CODED_SLASH = /&#0*47;|&#x0*2f;|&sol;|\\x2f|\\u002f|\\u\{0*2f\}|\\0?57(?![0-7])/gi
/** A web scheme whose colon is written as a character reference or a string escape. */
export const CODED_SCHEME =
  /(?<![a-z0-9+.-])(?:https?|wss?|ftps?|sftp)(?:&colon;|&#0*58;|&#x0*3a;|\\x3a|\\u003a|\\u\{0*3a\}|\\0?72(?![0-7]))/gi
/** A slash as written, escaped as JSON or a regex writes it, or coded. */
const SLASH_TOKEN = new RegExp(`${CODED_SLASH.source}|[/\\\\]`, 'iy')

/** The text from `i` to the end of the authority, trailing blanks dropped; at most 256 characters (fail closed). */
function authority(text: string, i: number): string {
  const rest = text.slice(i, i + 256)
  const cut = rest.slice(1).search(END) + 1
  let part = cut === 0 ? rest : rest.slice(0, cut)
  while (' \t\n\r\f\v'.includes(part.at(-1) ?? 'x')) part = part.slice(0, -1)
  return part
}

/** True when the backslash at `i` starts escapes (and breaks) followed by more host. Not when a blank with text after
 * it and no `@` comes before the authority ends (`\nThen sign in`, `\x07this page`): the parser refuses that, so
 * nothing is sent; nor when `openClass` (the host is `[`, a regex class such as `[\w.-]+`) and no `@` follows.
 * `\/` and `\\` end the host, and so does anything that is not a name or a user name (`\n"`, `\s+` in a regex). */
export function escapeHides(text: string, i: number, openClass: boolean): boolean {
  if ('/\\'.includes(text[i + 1] ?? '/')) return false
  const part = authority(text, i)
  if (openClass) return AT.test(part)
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

/** True when a character reference starts in the host part `[from, to)`: `evil&#46;com`, `&#101;vil.com`. */
export function entityIn(text: string, from: number, to: number): boolean {
  const host = text.slice(from, to) // Searched alone, so a host with no `&` costs its length, never the file's.
  for (let k = host.indexOf('&'); k !== -1; k = host.indexOf('&', k + 1)) {
    ENTITY.lastIndex = from + k
    if (ENTITY.test(text)) return true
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
