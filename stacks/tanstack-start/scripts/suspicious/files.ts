// Which files the suspicious-code check reads: every file under the roots except generated and vendored folders (the
// same ones the gate's other tools skip: .gitignore, .prettierignore, the jscpd config), lockfiles, documents, images
// and other binaries. A person adds `--exclude <path>` to the `check:suspicious` script for anything else, in the open
// where a reviewer sees it.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

import { type Finding, langOf, scanText } from './scan.ts'

/** Folders skipped at any depth: installed packages, version control, and the tools' caches and output. */
const ANYWHERE = new Set([
  '.git',
  'node_modules',
  '.wrangler',
  '.vite',
  '.tanstack',
  '.output',
  '.astro',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.turbo',
  '.cache',
  '.lighthouseci',
  'playwright-report',
  'test-results',
  'blob-report',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.venv',
  'venv',
])
/** Names that are build output at the root or beside a package's own manifest (`apps/web/dist`), and ordinary source elsewhere. */
const OUTPUT = new Set(['dist', 'build', 'out', 'coverage', 'target', 'vendor'])
const MANIFESTS = ['package.json', 'pyproject.toml', 'composer.json', 'Cargo.toml', 'go.mod']
const GENERATED = new Set([
  'routeTree.gen.ts',
  'worker-configuration.d.ts',
  'pnpm-lock.yaml',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'deno.lock',
  'Cargo.lock',
  'poetry.lock',
  'uv.lock',
  'Pipfile.lock',
  'composer.lock',
  'Gemfile.lock',
  'go.sum',
  // The kit's install record: file names and their hashes, long hex that nothing runs.
  '.onrails.json',
])
/** Documents and binaries nothing runs. A `.md` file can describe an eval; it cannot be one. */
const SKIPPED =
  /\.(?:md|mdx|txt|rst|map|snap|png|jpe?g|gif|webp|avif|ico|icns|bmp|tiff?|pdf|woff2?|ttf|otf|eot|zip|gz|tgz|bz2|xz|zst|7z|tar|jar|wasm|exe|dll|so|dylib|node|pyc|mp[34]|m4a|mov|webm|ogg|wav|flac|sqlite3?|db|pem|crt|cer|der|p12)$/i
const TOO_BIG = 10 * 1024 * 1024
const NUL_SCAN_BYTES = 8000

export interface ScanResult {
  scanned: number
  findings: Finding[]
}

const posix = (path: string) => path.split(sep).join('/')

export function* walk(dir: string, root: string, excluded: string[]): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    const rel = posix(relative(root, path))
    if (excluded.some((e) => rel === e || rel.startsWith(`${e}/`))) continue
    if (entry.isDirectory()) {
      const output =
        OUTPUT.has(entry.name) && (dir === root || MANIFESTS.some((m) => existsSync(join(dir, m))))
      if (ANYWHERE.has(entry.name) || output) continue
      yield* walk(path, root, excluded)
    } else if (entry.isFile() && !GENERATED.has(entry.name) && !SKIPPED.test(entry.name)) yield path
  }
}

/** A file over 10 MB is not read: it fails, so a payload can't hide by size. */
export const tooBig = (path: string): boolean => statSync(path).size > TOO_BIG

/** A file read as bytes, never as UTF-8, so a stray byte can't hide what follows it. `undefined` is a binary. */
export function readCode(path: string, rel: string): string | undefined {
  const text = readFileSync(path).toString('latin1')
  // A binary has a NUL byte early. A file with a code extension or a `#!` line is code whatever its bytes: a NUL in
  // front of `<?php` or past a shebang is how a file hides from a scan that skips binaries.
  if (!langOf(rel, text) && text.slice(0, NUL_SCAN_BYTES).includes('\0')) return undefined
  return text
}

function scanFile(path: string, rel: string): Finding[] {
  if (tooBig(path)) {
    return [
      {
        file: rel,
        line: 1,
        rule: 'encoded-blob',
        message: 'too big to scan (over 10 MB): split it, or exclude it on purpose',
      },
    ]
  }
  const text = readCode(path, rel)
  return text === undefined ? [] : scanText(rel, text)
}

/** Scans every file under `root`, minus the paths in `excluded` (relative to `root`, a file or a folder). */
export function scanTree(root: string, excluded: string[] = []): ScanResult {
  const findings: Finding[] = []
  let scanned = 0
  for (const path of walk(
    root,
    root,
    excluded.map((e) => e.replace(/\/+$/, '')),
  )) {
    scanned++
    findings.push(...scanFile(path, posix(relative(root, path))))
  }
  return { scanned, findings }
}
