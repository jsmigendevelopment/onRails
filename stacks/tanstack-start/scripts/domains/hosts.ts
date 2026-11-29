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
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1'])

// `https://`, `wss://` and the like, also with the slashes escaped as in JSON or a string (`https:\/\/`). The host part
// ends at a slash, a quote, a space or any other character an address cannot hold.
const ADDRESS = /\b(?:https?|wss?|ftps?|sftp):(?:\\?\/){2}((?:[^\s/\\?#'"`<>(),;|]|\\\.)+)/gi

export interface Reference {
  /** 1-based. */
  line: number
  /** The host as written, without user name or port. */
  host: string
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

/** The host an address's authority part names, or `undefined` when it is not a host (a pattern, nothing at all). A host
 * with a placeholder in it (`${name}.example.dev`, `:account.workers.dev`) keeps only its fixed tail, marked `dynamic`. */
function hostOf(authority: string): { host: string; dynamic: boolean } | undefined {
  // `\.` is a dot written inside a regular expression: `https:\/\/example\.com`.
  const host = authority.replaceAll('\\.', '.').replace(/^.*@/, '').toLowerCase()
  const v6 = /^\[([0-9a-f:]+)\]/.exec(host)
  if (v6) return { host: v6[1] ?? '', dynamic: false }
  if (!/^[a-z0-9$:{*-]/.test(host)) return undefined
  const bare = host.replace(/:(?:\d+|\$\{[^}]*\}?)?$/, '').replace(/\.+$/, '')
  if (!/[$:{}]/.test(bare)) return { host: bare, dynamic: false }
  const tail = bare.slice(Math.max(bare.lastIndexOf('}'), bare.lastIndexOf(':')) + 1)
  return tail ? { host: tail, dynamic: true } : undefined
}

const under = (host: string, base: string) => host.endsWith(`.${base}`)

/** True when the list, or the names no server answers to, allow the host. A dynamic host's tail must sit under one. */
function allowed(host: string, dynamic: boolean, list: AllowList): boolean {
  if (!dynamic && (LOOPBACK.has(host) || list.exact.has(host))) return true
  if (RESERVED_SUFFIXES.some((s) => host === s || under(host, s))) return true
  return list.wildcard.some((base) => under(host, base))
}

/** Every address in `text` whose host the list does not allow, with its line. */
export function outsideHosts(text: string, list: AllowList): Reference[] {
  const found: Reference[] = []
  for (const m of text.matchAll(ADDRESS)) {
    const named = hostOf(m[1] ?? '')
    if (!named || allowed(named.host, named.dynamic, list)) continue
    found.push({ line: text.slice(0, m.index).split('\n').length, host: named.host })
  }
  return found
}
