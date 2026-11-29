// `pnpm check:domains`: fails when a file names a web address whose host is not on the project's list, so a new place
// the code talks to is a line in `allowed-domains.txt` a reviewer sees (a change to it goes to the risky lane). The list
// is one domain a line, `*.domain` for its subdomains; `localhost`, loopback and the names no server answers to
// (`.invalid`, `.example`, `.test`, example.com, example.org, example.net) need no entry. It prints file:line and the
// host, never the whole address. An address built at run time is not seen: the review of the code is the check for it.
//   pnpm check:domains [folder] [--exclude <path>]...
import { readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

import { type AllowList, outsideHosts, parseList } from './domains/hosts.ts'
import { readCode, tooBig, walk } from './suspicious/files.ts'

const args = process.argv.slice(2)
const excluded: string[] = []
const roots: string[] = []
for (let i = 0; i < args.length; i++) {
  const arg = args[i] ?? ''
  if (arg === '--exclude') excluded.push((args[++i] ?? '').replace(/\/+$/, ''))
  else roots.push(arg)
}
if (excluded.includes('') || roots.length > 1 || roots.some((r) => r.startsWith('--'))) {
  console.error('Usage: pnpm check:domains [folder] [--exclude <path>]...')
  process.exit(2)
}
const root = roots[0] ?? '.'

let list: AllowList
try {
  list = parseList(readListFile(join(root, 'allowed-domains.txt')))
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(2)
}

function readListFile(path: string): string {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return '' // No list is an empty list: every outside domain fails.
  }
}

let scanned = 0
const failures: string[] = []
for (const path of walk(root, root, excluded)) {
  const rel = relative(root, path).split(sep).join('/')
  scanned++
  if (tooBig(path)) {
    failures.push(
      `${rel}:1: outbound-domain: too big to scan (over 10 MB): split it, or exclude it on purpose`,
    )
    continue
  }
  const text = readCode(path, rel)
  if (text === undefined) continue
  for (const ref of outsideHosts(text, list))
    failures.push(
      ref.why === 'outside'
        ? `${rel}:${ref.line}: outbound-domain: ${ref.text} is not in allowed-domains.txt`
        : `${rel}:${ref.line}: outbound-domain: unreadable host ${ref.text}: fix the address or add its domain on purpose`,
    )
}
if (failures.length) {
  console.error(failures.join('\n'))
  console.error(
    `\n${failures.length} address(es) to a domain that is not on the list. If the code should talk to it, add the ` +
      'domain to allowed-domains.txt (a reviewer reads that line); otherwise remove the address.',
  )
  // Not process.exit: a long report written to a pipe would be cut off, and the count with it.
  process.exitCode = 1
} else {
  console.log(`Outbound-domain check OK: ${scanned} files scanned, every address is on the list.`)
}
