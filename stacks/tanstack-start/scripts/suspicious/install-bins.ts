// Which package's bin an install script would run (#862). npm and pnpm put bins on a script's PATH from the package's
// own folder upward (`<folder>/node_modules/.bin`, then each `node_modules` above it; pnpm's slot folder holds the
// package's own dependencies, and its hidden hoisted folder comes last), so the nearest owner wins, never any package in
// the tree that happens to own the name. Reads folders and manifests only: nothing here runs or imports a package.
import { readdirSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'

import { agrees, type Manifest, readManifest } from './install-walk.ts'

export type BinOwner = { kind: 'none' } | { kind: 'ambiguous' } | { kind: 'owner'; trusted: boolean }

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

/** The names the project's own `package.json` declares as dependencies; none when it has no readable manifest. */
function declaredBy(root: string): string[] {
  try {
    const json = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as Record<string, unknown>
    return ['dependencies', 'devDependencies', 'optionalDependencies'].flatMap((field) => {
      const group = json[field]
      return group && typeof group === 'object' ? Object.keys(group) : []
    })
  } catch {
    // No project manifest (or one that does not parse) trusts nothing, which is the stricter reading.
    return []
  }
}

/** Each name the project declares to the real folder its own `node_modules/<name>` points at: the packages it chose. */
export function declaredFolders(root: string, modules: string): Map<string, string> {
  const folders = new Map<string, string>()
  for (const name of declaredBy(root)) {
    const at = real(join(modules, name))
    if (at) folders.set(name, at)
  }
  return folders
}

/**
 * The package whose bin `word` a script of the package in `dir` would run. Two owners in the same folder are
 * `ambiguous`. The winner is trusted only when it is the very folder the project's own `node_modules/<name>` points at,
 * for a name the project declares, and that folder agrees with the name and version its manifest claims.
 */
export function binOwner(
  modules: string,
  dir: string,
  word: string,
  declared: Map<string, string>,
): BinOwner {
  const self = real(dir)
  const top = real(modules) ?? resolve(modules)
  for (const folder of binFolders(modules, dir)) {
    const owners = new Map<string, Manifest>()
    for (const path of packagesIn(folder)) {
      const at = real(path)
      if (!at || at === self || owners.has(at)) continue
      const manifest = readManifest(at)
      if (manifest && manifest.bin[word] !== undefined) owners.set(at, manifest)
    }
    if (owners.size > 1) return { kind: 'ambiguous' }
    const [winner] = owners
    if (winner) {
      const [at, manifest] = winner
      return { kind: 'owner', trusted: declared.get(manifest.name) === at && agrees(top, at, manifest) }
    }
  }
  return { kind: 'none' }
}
