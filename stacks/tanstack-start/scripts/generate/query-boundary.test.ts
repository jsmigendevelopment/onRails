import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { generate, MOD, scratch, withScratchApps } from './harness.ts'

withScratchApps()

it('AC-2324-2: the generated list never passes one delete flag to all rows', () => {
  const dir = scratch(true)
  const section = readFileSync(join(dir, `src/modules/${MOD}/ui/sections/${MOD}-section.tsx`), 'utf8')
  expect(section).not.toContain('pending={remove.isPending}')
})

it('AC-2324-3: new:module starts its list read in the generated route', () => {
  const route = readFileSync(join(scratch(true), `src/routes/${MOD}.tsx`), 'utf8')
  expect(route).toContain('context.queryClient.query(dryWidgetsQueries.list())')
})

it('AC-2324-3: the generated list and an additional section select only the row fields', () => {
  const dir = scratch(true)
  const mod = join(dir, 'src/modules', MOD)
  expect(generate(dir, 'new-section.ts', [MOD, 'overdue']).status).toBe(0)
  for (const file of [`hooks/use-${MOD}.ts`, 'ui/sections/overdue-section.tsx']) {
    expect(readFileSync(join(mod, file), 'utf8')).toMatch(/select:.*map\(\(\{ id, title \}\)/)
  }
})
