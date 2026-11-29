// Finds the hosts a file's text names in web addresses and decides whether the project's list allows each one
// (`pnpm check:domains`, #861). A text scan, like the suspicious-code check: an address built at run time is not seen.

/** Names that can never reach a real server (RFC 2606 and RFC 6761), and the machine itself. Allowed with no list. */
const RESERVED_SUFFIXES = [
  'example',
  'invalid',
  'test',
  'localhost',
  'example.com',
  'example.net',
  'example.org',
]
/** The documentation address blocks (RFC 5737): no router sends them anywhere. */
const DOCUMENTATION_IPS = /^(?:192\.0\.2|198\.51\.100|203\.0\.113)\.\d{1,3}$/
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1'])

// What may stand in a host part: anything but a blank, a slash, a quote or another character that ends an address.
// A `\.` is a dot written inside a regular expression.
const HOST_PART = String.raw`((?:[^\s/\\?#'"\`<>(),;|]|\\\.)+)`
// A web scheme (http, https, ws, wss, ftp, ftps, sftp) and a colon. The two slashes may be escaped as in JSON, written
// as backslashes or left out: a browser reads all of them as the same address.
const SCHEME = new RegExp(String.raw`\b(?:https?|wss?|ftps?|sftp):(?:\\*[/\\]){0,2}${HOST_PART}`, 'gi')
// A protocol-relative address (two slashes, then a host, with no scheme): only where a string or an attribute value starts with
// it (after a quote, a backtick, `(` or `=`) and a host-shaped word follows at once (a dotted name, an IP or
// localhost), so a comment like `// note` is never one.
const RELATIVE =
  /(?<=['"`(=]\s{0,3})(?:\\?\/){2}((?:[a-z0-9\u0080-￿%*-]+\.)+[a-z0-9\u0080-￿%-]+|localhost|\[[0-9a-f:.]+\])(?::\d+)?(?![\w-])/giu

export interface Reference {
  /** 1-based. */
  line: number
  /** The host, or the address part that could not be read, escaped so it prints safely. */
  text: string
  why: 'outside' | 'unreadable'
}

export interface AllowList {
  exact: Set<string>
  /** Bases of `*.base` entries: any subdomain, never the bare domain. */
  wildcard: string[]
}

/** Parses allowed-domains.txt: one domain a line, `*.domain` for its subdomains, `#` for a comment. */
export function parseList(text: string): AllowList {
  const list: AllowList = { exact: new Set(), wildcard: [] }
  text.split('\n').forEach((raw, i) => {
    const entry = raw.replace(/#.*/, '').trim().toLowerCase()
    if (!entry) return
    if (!/^(?:\*\.)?[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(entry))
      throw new Error(`allowed-domains.txt line ${i + 1}: "${entry}" is not a domain name or *.domain`)
    if (entry.startsWith('*.')) list.wildcard.push(entry.slice(2))
    else list.exact.add(entry)
  })
  return list
}

/** Text safe to print: only letters, digits and `.-_:*[]` stay, the rest is written as `\u{..}`; cut at 60 characters. */
function printable(text: string): string {
  const shown = text.replace(/^.*@/, '').slice(0, 60)
  return shown.replace(/[^\w.:*[\]-]/gu, (c) => `\\u{${c.codePointAt(0)?.toString(16)}}`)
}

type Parsed = { host: string; dynamic: boolean } | 'skip' | 'unreadable'

/** The host of an address's authority part, as a browser reads it (user name, port, case, percent-escapes, other
 * alphabets and number forms all settled by the URL parser). A host with a placeholder in it (`${name}.cdn.dev`,
 * `:account.workers.dev`) keeps only its fixed tail, marked `dynamic`; one that is all placeholder is `skip`, an
 * address built at run time. What no browser could connect to is `skip` too: the inside of a regex character class. */
function hostOf(raw: string): Parsed {
  const authority = raw.replaceAll('\\.', '.')
  if (authority.startsWith('[') && !/^\[[0-9a-f:.]*:[0-9a-f:.]*\]/i.test(authority)) return 'skip'
  if (!/[${}]/.test(authority)) {
    try {
      const host = new URL(`https://${authority}`).hostname.replace(/^\[|\]$/g, '')
      if (host) return { host, dynamic: false }
    } catch {
      // Not an address a browser reads: try the placeholder form below (`localhost:4177.evil.example`).
    }
  }
  const bare = authority
    .replace(/^.*@/, '')
    .replace(/:(?:\d+|\$\{[^}]*\}?)?$/, '')
    .replace(/\.+$/, '')
  const tail = bare.slice(Math.max(bare.lastIndexOf('}'), bare.lastIndexOf(':')) + 1).toLowerCase()
  if (/[${}]/.test(authority) && (!tail || /[${}]/.test(tail))) return 'skip'
  return /^[\w*.-]+$/.test(tail) ? { host: tail, dynamic: true } : 'unreadable'
}

const under = (host: string, base: string) => host.endsWith(`.${base}`)

/** True when the list, or the names no server answers to, allow the host. A dynamic host's tail must sit under one. */
function allowed(host: string, dynamic: boolean, list: AllowList): boolean {
  if (!dynamic && (LOOPBACK.has(host) || DOCUMENTATION_IPS.test(host) || list.exact.has(host))) return true
  if (RESERVED_SUFFIXES.some((s) => host === s || under(host, s))) return true
  return list.wildcard.some((base) => under(host, base))
}

/** What to report for one authority part, or `undefined` when the list allows it. */
function judge(authority: string, list: AllowList): Omit<Reference, 'line'> | undefined {
  const named = hostOf(authority)
  if (named === 'skip') return undefined
  if (named === 'unreadable') return { text: printable(authority), why: 'unreadable' }
  return allowed(named.host, named.dynamic, list)
    ? undefined
    : { text: printable(named.host), why: 'outside' }
}

/** The offset where each line starts, once per file, so a line number is a binary search and never a rescan. */
function lineStarts(text: string): number[] {
  const starts = [0]
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1)
  return starts
}

function lineAt(starts: number[], offset: number): number {
  let low = 0
  let high = starts.length - 1
  while (low < high) {
    const mid = (low + high + 1) >> 1
    if ((starts[mid] ?? 0) <= offset) low = mid
    else high = mid - 1
  }
  return low + 1
}

/** Every address in `text` whose host the list does not allow or that cannot be read, in line order. */
export function outsideHosts(text: string, list: AllowList): Reference[] {
  const starts = lineStarts(text)
  const verdicts = new Map<string, Omit<Reference, 'line'> | undefined>()
  const found: Reference[] = []
  for (const m of [...text.matchAll(SCHEME), ...text.matchAll(RELATIVE)]) {
    const authority = m[1] ?? ''
    if (!verdicts.has(authority)) verdicts.set(authority, judge(authority, list))
    const verdict = verdicts.get(authority)
    if (verdict) found.push({ line: lineAt(starts, m.index), ...verdict })
  }
  return found.sort((a, b) => a.line - b.line)
}
