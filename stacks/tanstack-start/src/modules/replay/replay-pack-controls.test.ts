import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

// Every source file under dir, as a path relative to the pack root.
const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : []
  })

it('AC-3658-4: replay-pack-controls: WHEN the pack tests run THEN the replay fixture stays out of the starter app', () => {
  const outside = sourceFiles('src').filter((path) => !path.startsWith(join('src', 'modules', 'replay')))
  const importers = outside.filter((path) => /modules\/replay\b/.test(readFileSync(path, 'utf8')))
  expect(importers).toEqual([])
  // The grader and both controls ship together, so `pnpm test` always runs the self-test.
  const fixture = readdirSync(join('src', 'modules', 'replay', 'ui', 'components')).sort()
  expect(fixture).toEqual([
    'reading-capacity.faulty.tsx',
    'reading-capacity.tsx',
    'replay-reading-freshness.test.tsx',
  ])
})
