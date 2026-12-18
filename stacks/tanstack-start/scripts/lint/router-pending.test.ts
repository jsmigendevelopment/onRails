import { readFileSync } from 'node:fs'

import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// The stack skill's Loading rule, proved through the real config on a correct router and on one
// with the delay and minimum swapped (a rule that never fires, or fires on both, fails here).
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const file = 'src/router.tsx'
const rule = 'local/router-pending-defaults'

const router = (pending: string) =>
  `import { createRouter } from '@tanstack/react-router'\n\nimport { routeTree } from './routeTree.gen'\n\nexport function getRouter() {\n  return createRouter({\n    routeTree,\n${pending}\n  })\n}\n`

async function located(code: string) {
  const [result] = await eslint.lintText(code, { filePath: file })
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === rule)
    .map((m) => ({ ruleId: m.ruleId, line: m.line, column: m.column }))
}

describe('AC-2616-1: the router keeps the 300 ms delay and the 500 ms minimum', () => {
  it('reports only the swapped defaults, at each swapped property', async () => {
    const documented = router('    defaultPendingMs: 300,\n    defaultPendingMinMs: 500,')
    const swapped = router('    defaultPendingMs: 500,\n    defaultPendingMinMs: 300,')
    expect(await located(documented)).toEqual([])
    expect(await located(swapped)).toEqual([
      { ruleId: rule, line: 8, column: 5 },
      { ruleId: rule, line: 9, column: 5 },
    ])
  })

  it('reports a router that leaves the pair out, at createRouter()', async () => {
    expect(await located(router(''))).toEqual([
      { ruleId: rule, line: 6, column: 23 },
      { ruleId: rule, line: 6, column: 23 },
    ])
  })

  it('passes the pack router as it ships', async () => {
    expect(await located(readFileSync(file, 'utf8'))).toEqual([])
  })
})
