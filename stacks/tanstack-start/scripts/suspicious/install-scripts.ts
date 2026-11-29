// The install scripts of installed packages, read as text and scanned with the suspicious-code rules (#862, part of
// #838). npm runs `preinstall`, `install`, `postinstall` and `prepare` when a package is installed, so they are code
// that runs on a developer's machine before anyone reads it. Nothing here runs a script or imports a package. An allow
// comment in a dependency clears nothing: the person decides per package and version (`--allow <name>@<version>`).
import { type Dirent, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

import { scanText } from './scan.ts'

/** The lifecycle scripts a package manager runs on install. */
export const INSTALL_SCRIPTS = [
  'preinstall',
  'install',
  'postinstall',
  'prepare',
  'preprepare',
  'postprepare',
]

export interface InstallFinding {
  /** `name@version` as the manifest says. */
  pkg: string
  script: string
  /** Set when the hit is in a file the script runs, as `path:line`. */
  file?: string
  rule: string
  message: string
}

export interface InstallScan {
  packages: number
  scripts: number
  findings: InstallFinding[]
}

const MAX_FILE = 2 * 1024 * 1024
const MAX_FILES_PER_SCRIPT = 20
const CODE_FILE = /\.(?:[cm]?[jt]s|sh|bash|zsh|py|php|ps1)$/i
// What an interpreter is given (`node scripts/setup`, `sh ./run.sh`), and any word that names a code file.
const INTERPRETED =
  /(?:^|[\s;&|(])(?:node|nodejs|bun|deno|tsx|sh|bash|zsh|python[\d.]*|php)\s+(?:-{1,2}[\w-]+\s+)*['"]?([^\s'";&|)<>$`]+)/g
const NAMED = /(?:^|[\s;&|(='"])([^\s'";&|)<>$`=]+\.(?:[cm]?[jt]s|sh|bash|zsh|py|php|ps1))(?=$|[\s'";&|)])/gi

const readDir = (dir: string): Dirent[] => {
  try {
    return readdirSync(dir, { withFileTypes: true })
  } catch (e) {
    // A missing folder is an empty one; a folder that exists and cannot be read is not something to skip.
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw e
  }
}

/** Every real package folder under a `node_modules`: scoped, nested, and inside pnpm's `.pnpm` store. Links are skipped. */
function* packageDirs(modules: string): Generator<string> {
  for (const entry of readDir(modules)) {
    if (entry.isSymbolicLink() || !entry.isDirectory() || entry.name === '.bin') continue
    const path = join(modules, entry.name)
    if (entry.name === '.pnpm') {
      for (const slot of readDir(path))
        if (slot.isDirectory()) yield* packageDirs(join(path, slot.name, 'node_modules'))
    } else if (entry.name.startsWith('@')) {
      for (const inner of readDir(path)) if (inner.isDirectory()) yield* withNested(join(path, inner.name))
    } else if (!entry.name.startsWith('.')) yield* withNested(path)
  }
}

function* withNested(dir: string): Generator<string> {
  yield dir
  yield* packageDirs(join(dir, 'node_modules'))
}

/** The files in the package a script runs, by the rules above. A name with no extension also tries `.js`, `.cjs` and `.mjs`. */
function referencedFiles(text: string): string[] {
  const names = new Set<string>()
  for (const m of text.matchAll(INTERPRETED)) names.add(m[1] ?? '')
  for (const m of text.matchAll(NAMED)) names.add(m[1] ?? '')
  return [...names]
    .filter((n) => !/^[a-z][a-z0-9+.-]*:/i.test(n) && !n.startsWith('-'))
    .slice(0, MAX_FILES_PER_SCRIPT)
}

/** The scan of one script's own text plus the files it runs. Never prints or keeps the text. */
function scanScript(dir: string, pkg: string, script: string, text: string): InstallFinding[] {
  const out: InstallFinding[] = []
  // The label has no code extension, so the text is read as unknown-language: every rule but the loose ones.
  for (const f of scanText(`${pkg}#${script}`, text))
    out.push({ pkg, script, rule: f.rule, message: f.message })
  const unread = (file: string, why: string): InstallFinding => ({
    pkg,
    script,
    file,
    rule: 'scripts-not-read',
    message: why,
  })
  for (const name of referencedFiles(text)) {
    const root = resolve(dir)
    const candidates = CODE_FILE.test(name) ? [name] : [name, `${name}.js`, `${name}.cjs`, `${name}.mjs`]
    for (const candidate of candidates) {
      const path = resolve(root, candidate)
      const rel = relative(root, path).split(sep).join('/')
      let stat
      try {
        stat = lstatSync(path)
      } catch {
        continue
      }
      if (rel.startsWith('..') || stat.isSymbolicLink()) {
        out.push(
          unread(candidate, 'a file the script runs is a link or outside the package, so it was not read'),
        )
      } else if (stat.isFile() && stat.size > MAX_FILE) {
        out.push(unread(rel, 'a file the script runs is over 2 MB, so it was not read'))
      } else if (stat.isFile()) {
        for (const f of scanText(rel, readFileSync(path).toString('latin1')))
          out.push({ pkg, script, file: `${rel}:${f.line}`, rule: f.rule, message: f.message })
      }
      break
    }
  }
  return out
}

interface Manifest {
  pkg: string
  scripts: Record<string, unknown>
}

/** The manifest of a package folder: `undefined` for a folder with no `package.json` (a cache), `null` when it cannot be read or parsed. */
function readManifest(dir: string): Manifest | null | undefined {
  let raw: string
  try {
    raw = readFileSync(join(dir, 'package.json'), 'utf8')
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : null
  }
  try {
    const json = JSON.parse(raw) as { name?: unknown; version?: unknown; scripts?: unknown }
    const text = (v: unknown) => (typeof v === 'string' ? v : 'unknown')
    const scripts =
      json.scripts && typeof json.scripts === 'object' ? (json.scripts as Record<string, unknown>) : {}
    return { pkg: `${text(json.name)}@${text(json.version)}`, scripts }
  } catch {
    return null
  }
}

/** Scans every installed package under `<root>/node_modules`; `allowed` holds `name@version` strings left out on purpose. */
export function scanInstallScripts(
  root: string,
  allowed: string[] = [],
): InstallScan & { skipped: string[] } {
  const result: InstallScan & { skipped: string[] } = { packages: 0, scripts: 0, findings: [], skipped: [] }
  const modules = join(root, 'node_modules')
  for (const dir of packageDirs(modules)) {
    const manifest = readManifest(dir)
    if (manifest === undefined) continue
    result.packages++
    if (manifest === null) {
      const name = relative(modules, dir).split(sep).pop() ?? 'unknown'
      result.findings.push({
        pkg: `${name}@unknown`,
        script: 'package.json',
        rule: 'scripts-not-read',
        message: 'the manifest cannot be read or parsed, so its install scripts were not read',
      })
      continue
    }
    for (const script of INSTALL_SCRIPTS) {
      const text = manifest.scripts[script]
      if (typeof text !== 'string') continue
      result.scripts++
      const found = scanScript(dir, manifest.pkg, script, text)
      if (found.length && allowed.includes(manifest.pkg)) result.skipped.push(`${manifest.pkg} ${script}`)
      else result.findings.push(...found)
    }
  }
  return result
}
