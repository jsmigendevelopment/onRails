// What a bin name in an install script could run (#874, #875). A dependency's bin is unread unless the
// root link or shim proves it runs a declared package's own bin and no nearer .bin can shadow it.
import { accessSync, constants, readdirSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'

import { readInstallText } from './install-file.ts'
import { matchesPnpmShim } from './install-shim.ts'
import { agrees, binTarget, type Manifest, readManifest } from './install-walk.ts'

/** What the scan knows about the bin this command can run. */
export type BinOnPath =
  { kind: 'none' } | { kind: 'other' } | { kind: 'own'; file: string } | { kind: 'declared' }

const NONE = { kind: 'none' } as const
const OTHER = { kind: 'other' } as const
const MAX_ROOT_MANIFEST = 2 * 1024 * 1024

const real = (path: string): string | undefined => {
  try {
    return realpathSync(path)
  } catch {
    // A missing path or a link that cannot be followed proves nothing.
    return undefined
  }
}

const names = (folder: string): string[] => {
  try {
    return readdirSync(folder)
  } catch {
    return []
  }
}

/** The modules folders on the lookup path, including those under intervening scope and pnpm slot directories. */
function binFolders(modules: string, dir: string): string[] {
  const folders: string[] = []
  const hidden = join(modules, '.pnpm', 'node_modules')
  for (let p = dir; p === modules || p.startsWith(modules + sep); p = dirname(p)) {
    const folder = join(p, 'node_modules')
    if (folder !== hidden) folders.push(folder)
  }
  folders.push(modules)
  // pnpm's hidden hoisted bins follow the project bins.
  if (relative(modules, dir).split(sep)[0] === '.pnpm') folders.push(hidden)
  return folders
}

/** The package folders directly in a `node_modules` folder (a scope's packages too), links included. */
function packagesIn(folder: string): string[] {
  const found: string[] = []
  for (const name of names(folder)) {
    if (name.startsWith('.')) continue
    const path = join(folder, name)
    if (name.startsWith('@')) for (const inner of names(path)) found.push(join(path, inner))
    else found.push(path)
  }
  return found
}

function binEntries(folder: string, word: string): string[] | undefined {
  const bare = word.toLowerCase()
  const candidates =
    process.platform === 'win32'
      ? [bare, ...['.exe', '.cmd', '.bat', '.com'].map((ext) => bare + ext)]
      : [bare]
  try {
    // A macOS disk can find `.bin/tsc` for `TSC`.
    return readdirSync(join(folder, '.bin')).filter((name) => candidates.includes(name.toLowerCase()))
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? [] : undefined
  }
}

function ownFile(pkg: string, file: string): string | undefined {
  const rel = relative(pkg, file)
  return rel === '' || rel.startsWith('..') || rel.split(sep).includes('node_modules') ? undefined : rel
}

function shippedBin(folder: string, self: string, entries: string[]): BinOnPath {
  let own: BinOnPath = NONE
  for (const name of entries) {
    const at = real(join(folder, '.bin', name))
    const file = at && ownFile(self, at)
    if (!file) return OTHER
    own = { kind: 'own', file: file.split(sep).join('/') }
  }
  return own
}

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** The package names in a valid, plain project manifest. A malformed group invalidates every declaration. */
export function declaredNames(modules: string): ReadonlySet<string> {
  try {
    const raw = readInstallText(join(dirname(modules), 'package.json'), MAX_ROOT_MANIFEST)
    const json: unknown = raw === undefined ? undefined : JSON.parse(raw)
    const names = new Set<string>()
    if (!record(json)) return names
    for (const key of ['dependencies', 'devDependencies', 'optionalDependencies']) {
      if (!Object.hasOwn(json, key)) continue
      const group = json[key]
      if (!record(group) || Object.values(group).some((value) => typeof value !== 'string')) return new Set()
      for (const name of Object.keys(group)) names.add(name)
    }
    return names
  } catch {
    // Invalid JSON proves no declarations.
    return new Set()
  }
}

function ownersIn(folder: string, self: string, word: string): Map<string, Manifest> {
  const owners = new Map<string, Manifest>()
  for (const path of packagesIn(folder)) {
    const at = real(path)
    if (!at || at === self || owners.has(at)) continue
    const manifest = readManifest(at)
    if (manifest && binTarget(manifest, word)) owners.set(at, manifest)
  }
  return owners
}

/** Only the direct install or the direct package in its own pnpm slot can be the project's declared owner. */
function isDirectOwner(modules: string, at: string, manifest: Manifest): boolean {
  if (!agrees(modules, at, manifest)) return false
  const parts = relative(modules, at).split(sep)
  const direct = join(modules, manifest.name)
  const inSlot = parts[0] === '.pnpm' && parts.length === manifest.name.split('/').length + 3
  return (at === direct || inSlot) && real(direct) === at
}

function rootBinMatches(modules: string, at: string, manifest: Manifest, word: string): boolean {
  const bin = binTarget(manifest, word)
  if (!bin || !('file' in bin)) return false
  const file = join(at, bin.file)
  const target = real(file)
  if (!target || !ownFile(at, target)) return false
  const binDir = real(join(modules, '.bin'))
  if (!binDir) return false
  const entry = join(binDir, word)
  try {
    if (!statSync(target).isFile() || !statSync(entry).isFile()) return false
    accessSync(entry, constants.X_OK)
    return real(entry) === target || matchesPnpmShim(entry, binDir, modules, at, file)
  } catch {
    // A missing, non-executable or unreadable entry cannot establish a winner.
    return false
  }
}

function declaredBin(
  modules: string,
  owners: Map<string, Manifest>,
  word: string,
  declared: ReadonlySet<string> | undefined,
): boolean {
  if (!declared || owners.size !== 1) return false
  for (const [at, manifest] of owners)
    return (
      declared.has(manifest.name) &&
      isDirectOwner(modules, at, manifest) &&
      rootBinMatches(modules, at, manifest, word)
    )
  return false
}

/** Find the nearest owner and check every nearer .bin before trusting the root executable. */
export function binOnPath(
  modules: string,
  dir: string,
  word: string,
  declared?: ReadonlySet<string>,
): BinOnPath {
  const self = real(dir) ?? resolve(dir)
  const project = dirname(resolve(modules))
  const top = join(real(project) ?? project, 'node_modules')
  const caller = join(top, relative(modules, dir))
  let own: BinOnPath = NONE
  let nearest: Map<string, Manifest> | undefined
  for (const folder of binFolders(top, caller)) {
    const entries = binEntries(folder, word)
    if (!entries) return OTHER
    const owners = nearest ?? ownersIn(folder, self, word)
    if (folder === top && owners.size) {
      // A manifest can name a bin without putting it on PATH. The root entry and every folder before it matter.
      return own.kind === 'none' && entries.length === 1 && declaredBin(top, owners, word, declared)
        ? { kind: 'declared' }
        : OTHER
    }
    const shipped = shippedBin(folder, self, entries)
    if (shipped.kind === 'other') return OTHER
    if (shipped.kind === 'own' && own.kind === 'none') own = shipped
    if (owners.size) nearest = owners
  }
  return nearest ? OTHER : own
}
