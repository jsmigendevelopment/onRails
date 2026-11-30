// Licence allow-list: `pnpm check:licenses`, run before merge by `pnpm check:merge`. Fails on any
// installed package whose licence is not on the list, naming the package. Exceptions name the package, the reason and the
// date they were checked. Policy: .agents/skills/dependencies in the kit (permissive only in
// shipped code; no AGPL, SSPL, BUSL, source-available or GPL).
import { execFileSync } from 'node:child_process'

import { hasPackages, licenceAllowed, licenceVerdict } from './licenses/spdx.ts'

/** Permissive licences, safe in a product that may be closed-source or sold as a service. */
const ALLOWED = new Set([
  'MIT',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'ISC',
  '0BSD',
  'MIT-0', // MIT without the attribution clause (@csstools/color-helpers, via jsdom in the monorepo)
  'Zlib',
  'Unlicense',
  'CC0-1.0',
  'BSL-1.0',
  'MPL-2.0', // file-level copyleft: fine to use; publish changes you make to its files
  'BlueOak-1.0.0', // permissive (minimatch, graceful-fs and friends)
  'Python-2.0', // permissive (argparse)
  'CC-BY-4.0', // attribution licence for data (caniuse-lite browser data)
])

/** Reviewed licence expressions for packages used only by dev tooling. */
const DEV_ONLY_EXCEPTIONS = new Map([
  // sharp's prebuilt libvips binary, pulled in by miniflare (wrangler's local runtime) for local
  // image bindings. LGPL, dynamically linked, unmodified, and never bundled. Checked 2026-11-22.
  ['@img/sharp-libvips-linux-x64', 'LGPL-3.0-or-later'],
  ['@img/sharp-libvips-linux-arm64', 'LGPL-3.0-or-later'],
  ['@img/sharp-libvips-linuxmusl-x64', 'LGPL-3.0-or-later'],
  ['@img/sharp-libvips-linuxmusl-arm64', 'LGPL-3.0-or-later'],
  ['@img/sharp-libvips-darwin-arm64', 'LGPL-3.0-or-later'],
  ['@img/sharp-libvips-darwin-x64', 'LGPL-3.0-or-later'],
  ['@img/sharp-win32-x64', 'Apache-2.0 AND LGPL-3.0-or-later'],
  ['@img/sharp-win32-arm64', 'Apache-2.0 AND LGPL-3.0-or-later'],
])

type ListedPackage = { name: string; versions: string[] }
type Listing = Record<string, ListedPackage[]>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const nonblank = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0

function isListedPackage(value: unknown): value is ListedPackage {
  return (
    isRecord(value) &&
    nonblank(value.name) &&
    Array.isArray(value.versions) &&
    value.versions.length > 0 &&
    value.versions.every(nonblank)
  )
}

function isListing(value: unknown): value is Listing {
  return (
    isRecord(value) &&
    Object.entries(value).every(
      ([licence, packages]) =>
        nonblank(licence) &&
        Array.isArray(packages) &&
        packages.length > 0 &&
        packages.every(isListedPackage),
    )
  )
}

function list(prod: boolean): Listing {
  const bytes = execFileSync('pnpm', ['licenses', 'list', '--json', ...(prod ? ['--prod'] : [])], {
    shell: process.platform === 'win32',
    maxBuffer: 64 * 1024 * 1024,
  })
  let text: string
  try {
    // Keep a leading BOM so JSON.parse rejects it, as it did with the original UTF-8 decoding.
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    console.error('pnpm licenses list returned invalid UTF-8.')
    process.exit(1)
  }

  let listing: unknown
  try {
    listing = JSON.parse(text)
  } catch {
    console.error('pnpm licenses list returned invalid JSON.')
    process.exit(1)
  }
  if (!isListing(listing)) {
    console.error(
      'pnpm licenses list returned an invalid listing. Expected licence groups with package names and versions.',
    )
    process.exit(1)
  }
  return listing
}

const problems: string[] = []
const prod = list(true)
const everything = list(false)
// An empty listing means pnpm told us nothing, not that every licence is fine.
if (!hasPackages(prod) || !hasPackages(everything)) {
  console.error('pnpm licenses list returned no packages; refusing to pass a check that saw nothing.')
  process.exit(1)
}
for (const [licence, packages] of Object.entries(prod))
  if (!licenceAllowed(licence, ALLOWED))
    for (const p of packages)
      problems.push(`${p.name}@${p.versions.join(',')}: ${licence} (shipped dependency)`)

for (const [licence, packages] of Object.entries(everything)) {
  const verdict = licenceVerdict(licence, ALLOWED)
  if (verdict === true) continue
  for (const p of packages) {
    if (verdict === false && DEV_ONLY_EXCEPTIONS.get(p.name) === licence) continue
    if (!problems.some((x) => x.startsWith(`${p.name}@`)))
      problems.push(`${p.name}@${p.versions.join(',')}: ${licence}`)
  }
}

const shippedNames = new Set(Object.values(prod).flatMap((ps) => ps.map((p) => p.name)))
for (const name of DEV_ONLY_EXCEPTIONS.keys())
  if (shippedNames.has(name)) problems.push(`${name}: excepted as dev-only, but it is a shipped dependency`)

if (problems.length > 0) {
  console.error(`Licences not on the allow-list:\n  ${problems.join('\n  ')}`)
  console.error('Replace the package, or add a dated, reasoned exception in scripts/check-licenses.ts.')
  process.exit(1)
}
const count = Object.values(everything).reduce((n, ps) => n + ps.length, 0)
console.log(`Licences OK: ${count} packages, all on the allow-list or excepted with a reason.`)
