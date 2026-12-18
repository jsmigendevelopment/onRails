import { readFileSync } from 'node:fs'

import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// The stack skill's Gotcha 18, proved through the real config on a pair of routers: one whose query
// defaults set retryOnMount true and one that sets it false (a rule that flags both, or neither, fails).
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const file = 'src/router.tsx'
const rule = 'local/no-retry-on-mount'

const router = (retryOnMount: boolean) =>
  `import { QueryClient } from '@tanstack/react-query'\nimport { createRouter } from '@tanstack/react-router'\n\nimport { routeTree } from './routeTree.gen'\n\nexport function getRouter() {\n  const queryClient = new QueryClient({\n    defaultOptions: { queries: { retryOnMount: ${retryOnMount} } },\n  })\n  return createRouter({ routeTree, context: { queryClient } })\n}\n`

async function located(code: string) {
  const [result] = await eslint.lintText(code, { filePath: file })
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === rule)
    .map((m) => ({ ruleId: m.ruleId, line: m.line, column: m.column }))
}

describe('AC-2639-1: the query defaults keep a server-rendered error on hydration', () => {
  it('reports only the router whose default is true, at its retryOnMount', async () => {
    expect(await located(router(true))).toEqual([{ ruleId: rule, line: 8, column: 34 }])
    expect(await located(router(false))).toEqual([])
  })

  it('passes the pack router as it ships', async () => {
    expect(await located(readFileSync(file, 'utf8'))).toEqual([])
  })
})
