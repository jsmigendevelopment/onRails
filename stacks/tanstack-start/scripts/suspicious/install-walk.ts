// Which packages are installed, and what each one's manifest says (#874). Reads folders and `package.json` only:
// nothing here runs or imports a package.
import { type Dirent, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join, posix, relative, sep } from 'node:path'

export interface Manifest {
  name: string
  version: string
  main?: string
  /** Bin name, as npm normalises it, to the file it runs (no prototype, so `toString` is no bin). */
  bin: Record<string, string>
  /** `directories.bin` when there is no `bin`: every file in that folder becomes a bin, and the folder is not read. */
  binDir?: string
  /** The scripts, with no prototype. */
  scripts: Record<string, unknown>
}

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
export function* packageDirs(modules: string): Generator<string> {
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

const text = (v: unknown) => (typeof v === 'string' ? v : 'unknown')

/** The `.bin` name npm links for a bin key: `x/tsc`, `./tsc`, `x:tsc` and `x\\tsc` all become `tsc`; `..` becomes nothing. */
const binName = (key: string): string => posix.join('/', posix.basename(key.replace(/[\\:]/g, '/'))).slice(1)

/**
 * The bin entries as npm reads them: a string is the package's name, an array names each file by its base name. For
 * an array the name without its extension owns too, so a reading that differs from npm's reads more, never less.
 */
function binEntries(name: string, bin: unknown): [string, unknown][] {
  if (typeof bin === 'string') return [[name, bin]]
  if (!Array.isArray(bin)) return bin && typeof bin === 'object' ? Object.entries(bin) : []
  return bin
    .filter((f): f is string => typeof f === 'string')
    .flatMap((f) => {
      const base = posix.basename(f.replace(/\\/g, '/'))
      return [[base, f] as [string, unknown], [base.replace(/\.[^.]+$/, ''), f] as [string, unknown]]
    })
}

function binsOf(name: string, bin: unknown): Record<string, string> {
  const found: Record<string, string> = Object.create(null) as Record<string, string>
  for (const [key, file] of binEntries(name, bin)) {
    const as = binName(String(key))
    if (as && typeof file === 'string') found[as] = file
  }
  return found
}

/** The manifest of a package folder: `undefined` for a folder with no `package.json` (a cache), `null` when it cannot be read or parsed. */
export function readManifest(dir: string): Manifest | null | undefined {
  let raw: string
  try {
    raw = readFileSync(join(dir, 'package.json'), 'utf8')
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : null
  }
  try {
    const json = JSON.parse(raw) as Record<string, unknown>
    const name = text(json.name)
    const given = json.scripts && typeof json.scripts === 'object' ? json.scripts : {}
    const scripts = Object.assign(Object.create(null), given) as Record<string, unknown>
    const dirs = json.directories as Record<string, unknown> | undefined
    const binDir = !json.bin && typeof dirs?.bin === 'string' ? dirs.bin : undefined
    return {
      name,
      version: text(json.version),
      main: typeof json.main === 'string' ? json.main : undefined,
      bin: binsOf(name, json.bin),
      binDir,
      scripts,
    }
  } catch {
    return null
  }
}

/**
 * What a manifest's bins say a script's `word` runs: the file it names, or `folder` when `directories.bin` makes every
 * file there a bin. Names compare without case too, since a macOS disk finds `tsc` for `TSC`.
 */
export function binTarget(m: Manifest, word: string): { file: string } | { folder: string } | undefined {
  if (Object.hasOwn(m.bin, word)) return { file: m.bin[word] as string }
  const want = word.toLowerCase()
  const match = Object.keys(m.bin).find((name) => name.toLowerCase() === want)
  if (match !== undefined) return { file: m.bin[match] as string }
  return m.binDir === undefined ? undefined : { folder: m.binDir }
}

/**
 * Whether the package ships an `.npmrc` that npm or pnpm would read for a hand-off from its folder and that points
 * them elsewhere (`prefix`, `workspace`, another config file), or one the scan cannot read (a link, not a file).
 */
export function npmrcRedirects(dir: string): boolean {
  const path = join(dir, '.npmrc')
  try {
    if (!lstatSync(path).isFile()) return true
  } catch {
    // No `.npmrc`: nothing to read.
    return false
  }
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    // A file that is there and cannot be read could say anything.
    return true
  }
  return /^\s*(prefix|workspaces?|w|dir|userconfig|globalconfig|global|location|include-workspace-root)\s*=/im.test(
    text,
  )
}

/**
 * Whether the folder is where the manifest's name and version say. A package may claim any name, so a `--allow` for
 * `name@version` counts only for `node_modules/<name>` (npm and nested), or a `.pnpm/<name>@<version>` slot (scope as
 * `+`, a peer suffix after `_`). The version of a plain npm folder is the manifest's own: the lockfile pins it.
 */
export function agrees(modules: string, dir: string, m: Manifest): boolean {
  const parts = relative(modules, dir).split(sep)
  const names = m.name.split('/')
  if (m.name === 'unknown' || names.length > 2 || names.some((n) => !n || n === '.' || n === '..'))
    return false
  if (parts.slice(-names.length).join('/') !== m.name) return false
  if (parts[0] !== '.pnpm') return true
  const want = `${names.join('+')}@${m.version}`
  const slot = parts[1] ?? ''
  return (slot === want || slot.startsWith(`${want}_`)) && parts[2] === 'node_modules'
}

/** Code points that could forge a line or colour a terminal: controls, and invisible or direction-changing marks. */
const HIDDEN: [number, number][] = [
  [0, 31],
  [127, 159],
  [0xad, 0xad],
  [0x61c, 0x61c],
  [0x200b, 0x200f],
  [0x2028, 0x202e],
  [0x2060, 0x2064],
  [0x2066, 0x2069],
  [0xfeff, 0xfeff],
]

/** A name a manifest chose, with each hidden code point escaped as `\uXXXX`. */
export function printable(s: string): string {
  let out = ''
  for (const ch of s) {
    const n = ch.codePointAt(0) ?? 0
    out += HIDDEN.some(([lo, hi]) => n >= lo && n <= hi) ? `\\u${n.toString(16).padStart(4, '0')}` : ch
  }
  return out
}
