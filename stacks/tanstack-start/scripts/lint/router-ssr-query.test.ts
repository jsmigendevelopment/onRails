import { readFileSync } from 'node:fs'

import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// The stack skill's Router and Query SSR integration (Streaming, Gotcha 10), proved through the real
// config on getRouter() with and without setupRouterSsrQueryIntegration (a rule that never fires,
// or fires on both, fails here).
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const file = 'src/router.tsx'
const rule = 'local/router-ssr-query'

const router = (body: string) =>
  `import { QueryClient } from '@tanstack/react-query'\nimport { createRouter } from '@tanstack/react-router'\nimport { setupRouterSsrQueryIntegration } from '@tanstack/react-router-ssr-query'\n\nimport { routeTree } from './routeTree.gen'\n\nexport function getRouter() {\n  const queryClient = new QueryClient()\n${body}\n}\n`

const built = '  const router = createRouter({ routeTree, context: { queryClient } })\n'

async function located(code: string) {
  const [result] = await eslint.lintText(code, { filePath: file })
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === rule)
    .map((m) => ({
      ruleId: m.ruleId,
      line: m.line,
      column: m.column,
      pointsToFix: m.message.includes('setupRouterSsrQueryIntegration({ router, queryClient })'),
    }))
}

const reported = (line: number, column: number) => ({ ruleId: rule, line, column, pointsToFix: true })

describe('AC-12182023-1: a getRouter() without the SSR query integration is reported', () => {
  it('reports the router it builds and returns, at createRouter()', async () => {
    expect(await located(router(`${built}  return router`))).toEqual([reported(9, 18)])
  })

  it('reports a router returned straight from createRouter()', async () => {
    expect(await located(router('  return createRouter({ routeTree, context: { queryClient } })'))).toEqual([
      reported(9, 10),
    ])
  })

  it('reports an integration call that leaves out the queryClient', async () => {
    const partial = `${built}  setupRouterSsrQueryIntegration({ router })\n  return router`
    expect(await located(router(partial))).toEqual([reported(9, 18)])
  })
})

describe('AC-12182023-2: a getRouter() that passes its router and queryClient is clean', () => {
  it('is checked by the same enabled rule on src/router.tsx', async () => {
    const config = (await eslint.calculateConfigForFile(file)) as { rules: Record<string, unknown> }
    expect(config.rules[rule]).toEqual([2])
  })

  it('reports nothing on the documented integration', async () => {
    const documented = `${built}  setupRouterSsrQueryIntegration({ router, queryClient })\n  return router`
    expect(await located(router(documented))).toEqual([])
  })

  it('passes the pack router as it ships', async () => {
    expect(await located(readFileSync(file, 'utf8'))).toEqual([])
  })
})
