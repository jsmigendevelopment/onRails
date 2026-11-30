// Which files the suspicious-code check reads: every file under the roots except generated and vendored folders (the
// same ones the gate's other tools skip: .gitignore, .prettierignore, the jscpd config), lockfiles, documents, images
// and other binaries. A person adds `--exclude <path>` to the `check:suspicious` script for anything else, in the open
// where a reviewer sees it.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

import { MANIFESTS, skipsDirectory, skipsFile } from './scan-paths.mjs'
import { type Finding, langOf, scanText } from './scan.ts'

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
      const skipped = skipsDirectory(entry.name, dir === root, () =>
        MANIFESTS.some((m) => existsSync(join(dir, m))),
      )
      if (skipped) continue
      yield* walk(path, root, excluded)
    } else if (entry.isFile() && !skipsFile(entry.name)) yield path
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
