// What a bin name in an install script could run (#874). npm and pnpm put bins on a script's PATH from the package's
// own folder upward (`<folder>/node_modules/.bin`, then each `node_modules` above it; pnpm's hidden hoisted folder
// comes last). The scan reads only the package's own code, so any other installed package that owns the name on that
// path, and any `.bin` entry below the project's own that is not a link to the package's own file, is code it cannot
// read. Reads folders, links and manifests only: nothing here runs or imports a package.
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'

import { agrees, binTarget, readManifest } from './install-walk.ts'

/**
 * `other`: a package or `.bin` entry the scan does not read; `own`: a `.bin` link to this file of the package;
 * `declared`: the one package the project itself declares, which the person chose and the lockfile pins.
 */
export type BinOnPath =
  { kind: 'none' } | { kind: 'other' } | { kind: 'own'; file: string } | { kind: 'declared' }

const real = (path: string): string | undefined => {
  try {
    return realpathSync(path)
  } catch {
    // A broken link or a missing folder owns nothing.
    return undefined
  }
}

const names = (folder: string): string[] => {
  try {
    return readdirSync(folder)
  } catch {
    // No such folder: nothing in it is on the PATH.
    return []
  }
}

const exists = (path: string): boolean => {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

/** The `node_modules` folders whose packages' bins are on the PATH of a script of the package in `dir`, nearest first. */
export function binFolders(modules: string, dir: string): string[] {
  const top = resolve(modules)
  const folders = [join(resolve(dir), 'node_modules')]
  for (let p = resolve(dir); p.length > top.length;) {
    p = dirname(p)
    if (basename(p) === 'node_modules') folders.push(p)
  }
  if (relative(top, resolve(dir)).split(sep)[0] === '.pnpm') folders.push(join(top, '.pnpm', 'node_modules'))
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

/**
 * A `.bin/<word>` entry on the path. The project's own `node_modules/.bin` is left out: the package manager fills it
 * from installed packages, which `packagesIn` already sees. Any deeper one may have come inside a tarball.
 */
function shippedBin(top: string, folder: string, self: string, word: string): BinOnPath {
  if (resolve(folder) === top) return { kind: 'none' }
  const want = word.toLowerCase()
  // Without case too: a macOS disk finds `.bin/tsc` for `TSC`.
  const entries = names(join(folder, '.bin')).filter((name) => name.toLowerCase() === want)
  if (exists(join(folder, '.bin', word)) && !entries.includes(word)) entries.push(word)
  let own: BinOnPath = { kind: 'none' }
  for (const name of entries) {
    const at = real(join(folder, '.bin', name))
    const rel = at === undefined ? '..' : relative(self, at)
    if (rel.startsWith('..') || rel === '' || rel.split(sep).includes('node_modules'))
      return { kind: 'other' }
    own = { kind: 'own', file: rel.split(sep).join('/') }
  }
  return own
}

/** The package names the project's own `package.json` (the folder above `node_modules`) declares to install. */
function declaredNames(modules: string): string[] {
  try {
    const path = join(dirname(resolve(modules)), 'package.json')
    const json = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    return ['dependencies', 'devDependencies', 'optionalDependencies'].flatMap((key) => {
      const group = json[key]
      return group && typeof group === 'object' ? Object.keys(group) : []
    })
  } catch {
    // No readable project manifest: nothing is declared.
    return []
  }
}

/**
 * Whether `at` is the folder the project's own `node_modules/<name>` points at for a name it declares, and its
 * manifest agrees with that folder (so a package that only claims the name, or a link to a different package, is not).
 */
function isDeclared(modules: string, at: string): boolean {
  const manifest = readManifest(at)
  if (!manifest || !declaredNames(modules).includes(manifest.name)) return false
  return real(join(resolve(modules), manifest.name)) === at && agrees(resolve(modules), at, manifest)
}

/**
 * What `word` could run for a script of the package in `dir`: another package that owns that bin anywhere on the
 * path (by `bin`, an array, `directories.bin` or a name that differs only in case), or a deeper `.bin` entry that is not the package's own file, is `other`. The one exception is a single owner
 * in the nearest folder that has one, when it is a package the project declares (`declared`). Nothing on the path is `none` (a system command, or nothing).
 */
export function binOnPath(modules: string, dir: string, word: string): BinOnPath {
  const self = real(dir) ?? resolve(dir)
  const top = resolve(modules)
  let own: BinOnPath = { kind: 'none' }
  for (const folder of binFolders(modules, dir)) {
    const shipped = shippedBin(top, folder, self, word)
    if (shipped.kind === 'other') return shipped
    if (shipped.kind === 'own' && own.kind === 'none') own = shipped
    const owners = new Set<string>()
    for (const path of packagesIn(folder)) {
      const at = real(path)
      if (!at || at === self) continue
      const manifest = readManifest(at)
      if (manifest && binTarget(manifest, word)) owners.add(at)
    }
    if (owners.size === 0) continue
    // The nearest folder with an owner is the one the package manager puts first. A lone declared owner there is
    // trusted; two owners, an undeclared one, or the package's own link next to it could come first, so they fail.
    const [only] = [...owners]
    return owners.size === 1 && own.kind === 'none' && only !== undefined && isDeclared(modules, only)
      ? { kind: 'declared' }
      : { kind: 'other' }
  }
  return own
}
