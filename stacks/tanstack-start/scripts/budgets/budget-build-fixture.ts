import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const command = new URL('./check-budgets.ts', import.meta.url)
export const entry = '<script type="module" src="/assets/entry.js"></script>'

export function withBuild<T>(run: (dir: string, assets: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'budget-build-'))
  try {
    const assets = join(dir, 'dist', 'client', 'assets')
    mkdirSync(assets, { recursive: true })
    for (const file of ['entry.js', 'clerk-chunk.js', 'toaster-chunk.js', 'field-error-chunk.js']) {
      writeFileSync(join(assets, file), 'export const loaded = true')
    }
    return run(dir, assets)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
