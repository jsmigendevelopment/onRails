// Decides whether the project's list allows each host a file's text names in a web address (`pnpm check:domains`,
// #872). A text scan, like the suspicious-code check: an address built at run time is not seen. `addresses.ts` finds
// the addresses; the host is what the WHATWG URL parser reads, and what it cannot read is a finding, never a skip.
import { type Address, addresses } from './addresses.ts'
import { hasDomainDot, readHost } from './host-part.ts'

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
/** Printed instead of a host part that may hold a user name or password. */
const NOT_SHOWN = '(not shown)'

export interface Reference {
  /** 1-based. */
  line: number
  /** The host, or the part that could not be read, escaped so it prints safely, or a note when it is not shown. */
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
  return text.slice(0, 60).replace(/[^\w.:*[\]-]/gu, (c) => `\\u{${c.codePointAt(0)?.toString(16)}}`)
}

/** An unreadable host part as printed: never text after a `:` that is not a port, which may be a password. */
function shown(part: string): string {
  const colon = part.indexOf(':')
  return colon !== -1 && !/^\d*$/.test(part.slice(colon + 1)) ? NOT_SHOWN : printable(part)
}

const under = (host: string, base: string) => host.endsWith(`.${base}`)

/** True when the list, or the names no server answers to, allow the host. A dynamic host's tail must sit under one. */
function allowed(host: string, dynamic: boolean, list: AllowList): boolean {
  if (!dynamic && (LOOPBACK.has(host) || DOCUMENTATION_IPS.test(host) || list.exact.has(host))) return true
  if (RESERVED_SUFFIXES.some((s) => host === s || under(host, s))) return true
  return list.wildcard.some((base) => under(host, base))
}

/** What a protocol-relative host after `(`, `=`, `,` or `;` (outside a string) may hold, so a regex literal (`(/\\s+`,
 * `= /\\d/`) is not read as one. `,`, `;` and `)` end a host (`srcset`, `url(//host)`), as in `readHost`. */
const LOOSE_HOST = /^(?:[\w.%:[\],;)-]|\P{ASCII})+$/u

/** A file is read as bytes (latin1), so a UTF-8 host arrives as its bytes: read them as UTF-8 when they are, so
 * `evil。com` is the `evil.com` the parser reads. */
function fromBytes(text: string): string {
  if (!/[\x80-\xff]/.test(text) || /[\u0100-\uffff]/.test(text)) return text
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(text, (c) => c.charCodeAt(0)))
  } catch {
    return text // Not UTF-8: the parser refuses the bytes, and the host is reported as unreadable.
  }
}

/** True when `text`, as the parser reads it, is shaped like a domain or an IP (`evil%2ecom`, `16843009`), or it is
 * bracketed; text the parser refuses counts when it holds a dotted name. */
function hostShaped(text: string): boolean {
  if (text.startsWith('[')) return true
  try {
    return hasDomainDot(new URL(`https://${text}`).hostname)
  } catch {
    return hasDomainDot(text) // The parser refuses it: a dotted name is still reported, as unreadable.
  }
}

/** What to report for one address, or `undefined` when the list allows it or it names no host. A protocol-relative
 * one counts only when the host the parser reads looks like a domain or an IP, so `'//' + path` and `'// note'` are
 * not addresses (#872: the parsed host, never the raw text), or when the text hides more host (fail closed). */
function judge(address: Address, list: AllowList): Omit<Reference, 'line'> | undefined {
  const host = fromBytes(address.host)
  // `\.` is a dot in a JS string, as `readHost` reads it; the parser alone would stop at the backslash.
  if (address.relative && !address.joined && !hostShaped(host.replaceAll('\\.', '.'))) return undefined
  if (address.loose && !LOOSE_HOST.test(host)) return undefined
  if (address.tooLong) return { text: '(over 255 characters)', why: 'unreadable' }
  const named = address.joined ? 'unreadable' : readHost(host)
  if (named === 'unreadable') return { text: shown(host), why: 'unreadable' }
  const outside = named.find((n) => !allowed(n.host, n.dynamic, list))
  if (!outside) return undefined
  return outside.hidden
    ? { text: NOT_SHOWN, why: 'unreadable' }
    : { text: printable(outside.host), why: 'outside' }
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
  for (const address of addresses(text)) {
    const { relative, loose, tooLong, joined, host } = address
    const key = JSON.stringify([relative, loose, tooLong, joined, host])
    if (!verdicts.has(key)) verdicts.set(key, judge(address, list))
    const verdict = verdicts.get(key)
    if (verdict) found.push({ line: lineAt(starts, address.index), ...verdict })
  }
  return found.sort((a, b) => a.line - b.line)
}
