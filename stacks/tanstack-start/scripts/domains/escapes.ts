// String escapes inside a host part (#872): a JS string reads `\x40evil.com` as `@evil.com` and `\tevil.com` as a
// tab the URL parser drops, so the host the code reaches is not the text before the backslash.

/** One string escape: `\xHH`, `\uHHHH`, `\u{H}`, up to three octal digits, or one character. */
const ESCAPE = /\\(?:x[0-9a-f]{2}|u[0-9a-f]{4}|u\{[0-9a-f]{1,6}\}|[0-7]{1,3}|[^])/iy
/** What is still host to the parser after an escape: a name character or a user-name `@`. */
const NAME = /[\w.%@-]|\P{ASCII}/u
/** Tabs and line ends, which the parser drops: a run of them is one step. */
const BREAKS = /[\t\n\r]+/y
/** Where an authority ends however it is written. A blank does not: the parser refuses a host with one. */
const END = /['"`<>/?#]|\\\\/
/** A blank that is not a tab or line end. */
const BLANK = /[^\S\t\n\r]/

/** True when the backslash at `i` starts escapes (and breaks) followed by more host, unless a blank with text after
 * it comes before the authority ends (`\nThen sign in`, `\x07this page`): the parser refuses that, so nothing is
 * sent. `\/` and `\\` end the host, and so does anything that is not a name (`\n"`, `\s+` in a regex). */
export function escapeHides(text: string, i: number): boolean {
  let p = i
  for (let n = 0; n < 16 && !NAME.test(text[p] ?? ''); n++) {
    BREAKS.lastIndex = ESCAPE.lastIndex = p
    if (BREAKS.test(text)) p = BREAKS.lastIndex
    else if (text[p] !== '\\' || '/\\'.includes(text[p + 1] ?? '/') || !ESCAPE.test(text)) return false
    else p = ESCAPE.lastIndex
  }
  // Up to 256 characters to the end of the authority; a longer run fails closed.
  const rest = text.slice(i + 1, i + 257)
  const cut = rest.search(END)
  return !BLANK.test((cut === -1 ? rest : rest.slice(0, cut)).trimEnd())
}
