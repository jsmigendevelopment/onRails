// Turns the host part of one address (the authority after any user name, at most 256 characters) into the hosts to
// judge, as the WHATWG URL parser reads them (#872). Placeholders (`${x}`, `{x}`, `$X`, `<x>`, `:name`) keep their
// fixed text; what the parser refuses is 'unreadable', and the caller reports it.

export interface Named {
  host: string
  /** A placeholder stands before it: a listed `*.domain` must cover it. */
  dynamic: boolean
  /** Read around a port that is not a number: printed as "not shown", since the text may be a user name. */
  hidden: boolean
}
export type Read = Named[] | 'unreadable'

/** Characters that end a host in source text: list separators, brackets of a call or sentence, quotes. */
const SEPARATORS = `,;|()'"\``
/** A dot with a name character on each side: the shape of a domain (`a.b`), not `.` or `a.`. */
export const hasDomainDot = (text: string) => /[^.]\.[^.]/.test(text)

/** The host the URL parser reads, brackets and trailing dots dropped; `undefined` when it throws. */
function parse(name: string): string | undefined {
  try {
    let host = new URL(`https://${name}`).hostname
    if (host.startsWith('[')) host = host.slice(1, -1)
    while (host.endsWith('.')) host = host.slice(0, -1)
    return host || undefined
  } catch {
    return undefined // The parser refuses it: the caller reports an unreadable host.
  }
}

/** `$X` (a shell variable), or `:name` at the start of a label (a Cloudflare `_headers` rule). */
function startsWord(h: string, i: number): boolean {
  const next = h[i + 1] ?? ''
  if (h[i] === '$') return /\w/.test(next)
  return h[i] === ':' && (i === 0 || h[i - 1] === '.') && /[a-z_]/i.test(next)
}

/** Where a placeholder that starts at `i` ends (`i` when none does): `${x}`, `{x}` (a Python f-string), `<x>`, `$X`
 * (a shell variable) and `:name` at the start of a label (a Cloudflare `_headers` rule). */
function placeholderEnd(h: string, i: number): number {
  const c = h[i]
  if (c === '{' || c === '<' || (c === '$' && h[i + 1] === '{')) {
    const close = h.indexOf(c === '<' ? '>' : '}', i)
    return close === -1 ? h.length : close + 1
  }
  if (!startsWord(h, i)) return i
  let j = i + 1
  while (/\w/.test(h[j] ?? '')) j++
  return j
}

/** The host part cut at separators into pieces, each the fixed text before, between and after its placeholders. */
function pieces(h: string): string[][] {
  const out: string[][] = [[]]
  let fixed = ''
  let i = 0
  while (i < h.length) {
    const end = placeholderEnd(h, i)
    const piece = out[out.length - 1] ?? []
    if (end > i || SEPARATORS.includes(h[i] ?? '')) {
      piece.push(fixed)
      fixed = ''
      if (end === i) out.push([])
      i = Math.max(end, i + 1)
    } else fixed += h[i++]
  }
  out[out.length - 1]?.push(fixed)
  return out
}

const named = (host: string, dynamic = false, hidden = false): Named => ({ host, dynamic, hidden })

/** A host with no dot and a character no DNS name has (`s+`, from `https:\/\/\S+` in a regex): nothing connects
 * to it. */
const junk = (host: string) => !host.includes('.') && !host.includes(':') && /[^a-z0-9_-]/.test(host)

/** A host part that starts with `[`: an IPv6 address, or the inside of a regex character class (`[a-z]+\.dev`, a lone
 * `[`), which the parser refuses and no client connects to, skipped unless more of a host name follows its `]`. */
function bracketed(h: string): Read {
  const close = h.indexOf(']')
  if (close === -1) return []
  const inside = h.slice(1, close)
  const next = h[close + 1]
  if (inside.includes(':') && /^[0-9a-f:.]+$/i.test(inside)) {
    const host = next === undefined || next === ':' ? parse(h.slice(0, close + 1)) : undefined
    return host ? [named(host)] : 'unreadable'
  }
  return next === undefined || next === ':' || !/[\w.%-]|\P{ASCII}/u.test(next) ? [] : 'unreadable'
}

/** A host with no placeholder. A port that is not a number (`localhost:4177.evil.example`) makes the parser throw, so
 * no client connects; the name before it is judged, and the text after it when that is a domain. */
function fixedHost(text: string): Read {
  let name = text
  while (name.startsWith('.')) name = name.slice(1)
  if (!name) return []
  if (name.startsWith('[')) return bracketed(name)
  const host = parse(name)
  if (host) return junk(host) ? [] : [named(host)]
  const colon = name.indexOf(':')
  const head = colon === -1 ? undefined : parse(name.slice(0, colon))
  const rest = name.slice(colon + 1)
  const after = hasDomainDot(rest) ? parse(rest) : ''
  if (!head || after === undefined) return 'unreadable'
  return [named(head, false, true), ...(after ? [named(after, false, true)] : [])]
}

/** The fixed text before the first placeholder, judged as a whole host when it is one: it holds a port colon, or a dot
 * and does not end in `.` or `-` (`evil.com${path}`). A prefix (`api.${zone}`, `pr-${n}`, `cdn${n}`) is not. */
function head(text: string): Read {
  const colon = text.indexOf(':')
  const name = colon === -1 ? text : text.slice(0, colon)
  if (!name || (colon === -1 && (!name.includes('.') || name.endsWith('.') || name.endsWith('-')))) return []
  return fixedHost(name)
}

/** Fixed text after a placeholder (`.cdn.example.dev`, `-app.acme.workers.dev`), port dropped: the end of a host that a
 * listed `*.domain` must cover. With no dot it holds no domain, and the host is all run-time. */
function tail(text: string): Read {
  const colon = text.indexOf(':')
  let name = (colon === -1 ? text : text.slice(0, colon)).toLowerCase()
  while (name.endsWith('.')) name = name.slice(0, -1)
  if (!name.includes('.')) return []
  return /^[a-z0-9.*_-]+$/.test(name) ? [named(name, true)] : 'unreadable'
}

/** The hosts to judge in one host part; none when it is built at run time (`${host}`, `${a}:${b}`). A piece after a
 * separator counts only when it holds a domain: `https://a.example,https://b.example` is two addresses, and
 * `a.example).b.example` is read as both names. */
export function readHost(part: string): Read {
  const found: Named[] = []
  for (const [i, piece] of pieces(part.replaceAll('\\.', '.')).entries()) {
    const [first = '', ...after] = piece
    if (i > 0 && !piece.some(hasDomainDot)) continue
    const read = after.length ? [head(first), ...after.map(tail)] : [fixedHost(first)]
    for (const r of read) {
      if (r === 'unreadable') return r
      found.push(...r)
    }
  }
  return found
}
