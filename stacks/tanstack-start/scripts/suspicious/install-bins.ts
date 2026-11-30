// A bin in a lifecycle script is unread unless it is the caller's own code or the whole lookup path proves
// which bin of a project dependency will run. This reads directories, links and manifests without running them.
import { accessSync, constants, lstatSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

import { readInstallText } from './install-file.ts'
import { matchesPnpmShim } from './install-shim.ts'
import { agrees, binTarget, type Manifest, readManifest } from './install-walk.ts'

/** What the scan knows about the bin this command can run. */
export type BinOnPath =
  | { kind: 'none' }
  | { kind: 'other' }
  | { kind: 'own'; file: string }
  | { kind: 'declared' }

const NONE = { kind: 'none' } as const
const OTHER = { kind: 'other' } as const
const MAX_ROOT_MANIFEST = 2 * 1024 * 1024
const NPM_NAME = /^(?:@[a-z0-9-][a-z0-9._-]*\/)?[a-z0-9-][a-z0-9._-]*$/
const RESERVED_NAMES = new Set(['node_modules', 'favicon.ico'])

const real = (path: string): string | undefined => {
  try {
    return realpathSync(path)
  } catch {
    // A missing path or a link that cannot be followed proves nothing.
    return undefined
  }
}

function present(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch (error) {
    // Fail closed on errors other than absence, including a directory that cannot be traversed.
    return (error as NodeJS.ErrnoException).code !== 'ENOENT'
  }
}

function names(folder: string): string[] | undefined {
  try {
    return readdirSync(folder)
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' && !present(folder) ? [] : undefined
  }
}

/** All bins and manifest owners on the path, including the bins pnpm keeps in its hidden hoisted folder. */
function binFolders(modules: string, dir: string): string[] {
  const folders: string[] = []
  const store = join(modules, '.pnpm')
  const hidden = join(store, 'node_modules')
  for (let p = dir; p === modules || p.startsWith(modules + sep); p = dirname(p)) {
    const folder = join(p, 'node_modules')
    if (folder !== hidden) folders.push(folder)
  }
  folders.push(modules)
  if (dir.startsWith(store + sep)) folders.push(hidden)
  return folders
}

function packagesIn(folder: string): string[] | undefined {
  const listing = names(folder)
  if (!listing) return undefined
  const found: string[] = []
  for (const name of listing) {
    if (name.startsWith('.')) continue
    const path = join(folder, name)
    if (!name.startsWith('@')) found.push(path)
    else {
      const inner = names(path)
      if (!inner) return undefined
      for (const pkg of inner) found.push(join(path, pkg))
    }
  }
  return found
}

function binEntries(folder: string, word: string): string[] | undefined {
  const dir = join(folder, '.bin')
  const listing = names(dir)
  if (!listing) return undefined
  const bare = word.toLowerCase()
  const candidates =
    process.platform === 'win32'
      ? [bare, ...['.exe', '.cmd', '.bat', '.com'].map((ext) => bare + ext)]
      : [bare]
  // A macOS disk can find `.bin/tsc` for `TSC`. Keep the exact probe for paths such as `pnpm exec ./tool`.
  const entries = listing.filter((name) => candidates.includes(name.toLowerCase()))
  if (!entries.includes(word) && present(join(dir, word))) entries.push(word)
  return entries.map((entry) => join(dir, entry))
}

function ownFile(pkg: string, file: string): string | undefined {
  const rel = relative(pkg, file)
  return rel === '' || rel.startsWith('..') || isAbsolute(rel) || rel.split(sep).includes('node_modules')
    ? undefined
    : rel
}

function executableFile(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false
    accessSync(path, constants.X_OK)
    return true
  } catch {
    // Missing or inaccessible files cannot be verified as executables.
    return false
  }
}

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** The package names in a valid, plain project manifest. A malformed group invalidates every declaration. */
export function declaredNames(modules: string): ReadonlySet<string> {
  try {
    const raw = readInstallText(join(dirname(modules), 'package.json'), MAX_ROOT_MANIFEST)
    const json: unknown = raw === undefined ? undefined : JSON.parse(raw)
    const declared = new Set<string>()
    if (!record(json)) return declared
    for (const key of ['dependencies', 'devDependencies', 'optionalDependencies']) {
      if (!Object.hasOwn(json, key)) continue
      const group = json[key]
      if (!record(group) || Object.values(group).some((value) => typeof value !== 'string')) return new Set()
      for (const name of Object.keys(group)) declared.add(name)
    }
    return declared
  } catch {
    // Invalid JSON proves no declarations.
    return new Set()
  }
}

interface Lookup {
  complete: boolean
  root: string[]
  nearby: string[]
  owners: Map<string, Manifest>
}

function inspectLookup(folders: string[], modules: string, word: string): Lookup | undefined {
  const lookup: Lookup = { complete: true, root: [], nearby: [], owners: new Map() }
  const seen = new Set<string>()
  for (const folder of folders) {
    const entries = binEntries(folder, word)
    const packages = packagesIn(folder)
    if (!entries || !packages) return undefined
    if (folder === modules) lookup.root = entries
    else lookup.nearby.push(...entries)
    for (const path of packages) {
      const at = real(path)
      if (!at) {
        lookup.complete = false
        continue
      }
      if (seen.has(at)) continue
      seen.add(at)
      const manifest = readManifest(at)
      if (manifest === null) lookup.complete = false
      if (manifest && binTarget(manifest, word)) lookup.owners.set(at, manifest)
    }
  }
  return lookup
}

function isDirectOwner(modules: string, at: string, manifest: Manifest): boolean {
  const name = manifest.name
  if (name.length > 214 || !NPM_NAME.test(name) || RESERVED_NAMES.has(name) || !agrees(modules, at, manifest))
    return false
  const parts = relative(modules, at).split(sep)
  const direct = join(modules, name)
  const inSlot = parts[0] === '.pnpm' && parts.length === name.split('/').length + 3
  return (at === direct || inSlot) && real(direct) === at
}

function insideBinPath(path: string): boolean {
  return path.split(sep).some((part, i, parts) => part === '.bin' && parts[i - 1] === 'node_modules')
}

function shimInterpreter(binDir: string, folders: string[]): boolean {
  if (process.platform === 'win32' || !executableFile('/bin/sh')) return false
  // The shim can prefer an adjacent executable over PATH, including node.exe on some hosts.
  if (['node', 'node.exe'].some((name) => present(join(binDir, name)))) return false
  const installed = real(process.execPath)
  if (!installed || insideBinPath(installed)) return false
  for (const folder of folders) {
    if (binEntries(folder, 'node')?.length !== 0 || binEntries(folder, 'node.exe')?.length !== 0) return false
  }
  // After the lifecycle's prepended bins, the first executable node on the caller's inherited PATH must be
  // the installed runtime running this check. Relative or empty PATH entries depend on the caller's CWD.
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(dir)) return false
    const entry = join(dir, 'node')
    if (!executableFile(entry)) continue
    const actualDir = real(dir)
    return (
      !insideBinPath(dir) &&
      real(entry) === installed &&
      !folders.some((folder) => real(join(folder, '.bin')) === actualDir)
    )
  }
  return false
}

function declaredBin(
  modules: string,
  folders: string[],
  lookup: Lookup,
  owner: [string, Manifest],
  word: string,
  declared: ReadonlySet<string> | undefined,
): boolean {
  const [at, manifest] = owner
  if (!declared?.has(manifest.name) || !lookup.complete || lookup.owners.size !== 1) return false
  if (!isDirectOwner(modules, at, manifest)) return false
  const bin = binTarget(manifest, word)
  if (!bin || !('file' in bin)) return false
  // npm normalizes targets for the general scan. An absolute or escaping literal cannot establish ownership.
  const raw = bin.raw.replace(/\\/g, '/')
  if (raw.startsWith('/') || /^[a-z]:/i.test(raw) || raw.split('/').includes('..')) return false
  const file = join(at, bin.file)
  const target = real(file)
  if (!target || !ownFile(at, target) || !executableFile(target)) return false
  const [entry] = lookup.root
  if (lookup.root.length !== 1 || !entry || !executableFile(join(modules, '.bin', word))) return false
  return [entry, ...lookup.nearby].every((candidate) => {
    if (!executableFile(candidate)) return false
    if (real(candidate) === target) return true
    const binDir = real(dirname(candidate))
    return (
      binDir !== undefined &&
      matchesPnpmShim(candidate, binDir, modules, at, file) &&
      shimInterpreter(binDir, folders)
    )
  })
}

function ownBin(lookup: Lookup, self: string, word: string): BinOnPath {
  let own: BinOnPath = NONE
  for (const entry of lookup.nearby) {
    const at = real(entry)
    const file = at && ownFile(self, at)
    if (!file) return OTHER
    if (own.kind === 'none') own = { kind: 'own', file: file.split(sep).join('/') }
  }
  const caller = lookup.owners.get(self)
  const bin = caller && binTarget(caller, word)
  const target = bin && 'file' in bin ? real(join(self, bin.file)) : undefined
  return lookup.root.every((entry) => target && real(entry) === target) ? own : OTHER
}

/** Check every bin and manifest on the lookup path before trusting a declaration. */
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
  const folders = binFolders(top, caller)
  const lookup = inspectLookup(folders, top, word)
  if (!lookup) return OTHER
  const owner = [...lookup.owners].find(([at]) => at !== self)
  if (!owner) return ownBin(lookup, self, word)
  return declaredBin(top, folders, lookup, owner, word, declared) ? { kind: 'declared' } : OTHER
}
