import { createHash } from 'node:crypto'
import { join, relative, sep } from 'node:path'

import { readInstallText } from './install-file.ts'

// The pack's pinned pnpm emits this POSIX Node shim for a virtual-store bin. Hash the entire shape, including
// every exec branch and NODE_PATH assignment. The target comment alone is editable and proves nothing.
// The captured template is cli/test/fixtures/suspicious-code/install-scripts/ok/pnpm-playwright-shim.txt.
const PNPM_NODE_SHIM = 'd1efae8fe4a4d891c85c7c8d45202bd34ae93b021171b2e87725a1d07909ff89'
const MAX_SHIM = 64 * 1024

/** Verify the installed pnpm shim against the expected bin file and its own slot's module paths. */
export function matchesPnpmShim(
  entry: string,
  binDir: string,
  modules: string,
  owner: string,
  file: string,
): boolean {
  const [store, slot] = relative(modules, owner).split(sep)
  if (store !== '.pnpm' || !slot) return false
  const fromBin = (path: string) => relative(binDir, path).split(sep).join('/')
  const paths = [
    [fromBin(file), 'bin'],
    [fromBin(join(owner, 'node_modules')), 'package-modules'],
    [fromBin(join(modules, store, slot, 'node_modules')), 'slot-modules'],
    [fromBin(join(modules, store, 'node_modules')), 'store-modules'],
  ] as const
  // Only plain relative literals can occupy these slots. The placeholders cannot come from the input file.
  if (paths.some(([path]) => !/^[\w@./()+-]+$/.test(path))) return false
  const source = readInstallText(entry, MAX_SHIM)
  if (source === undefined || source.includes('\0')) return false
  const shape = paths.reduce((text, [path, key]) => text.replaceAll(path, `\0${key}\0`), source)
  return createHash('sha256').update(shape).digest('hex') === PNPM_NODE_SHIM
}
