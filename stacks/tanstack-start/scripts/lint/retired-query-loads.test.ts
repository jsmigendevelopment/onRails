import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// The stack skill's Gotcha 11, proved through the real config the way lint-rules.test.ts does:
// the probes are text, so the type-aware rules are off.
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const rule = 'local/retired-query-loads'
const file = 'src/routes/probe.tsx'

const route = (loader: string) =>
  `import { createFileRoute } from '@tanstack/react-router'\n\nexport const Route = createFileRoute('/probe')({\n${loader}\n})\n`

const located = async (code: string) =>
  ((await eslint.lintText(code, { filePath: file }))[0]?.messages ?? [])
    .filter((m) => m.ruleId === rule)
    .map((m) => ({
      line: m.line,
      column: m.column,
      names: m.message.includes('`queryClient.prefetchQuery()`'),
    }))

describe('AC-2635-1: loaders start reads with query(), not the retired calls', () => {
  it('reports only the loader that calls prefetchQuery, at the call', async () => {
    const retired = route('  loader: ({ context }) => context.queryClient.prefetchQuery(options),')
    const current = route('  loader: ({ context }) => context.queryClient.query(options),')
    expect(await located(retired)).toEqual([{ line: 4, column: 48, names: true }])
    expect(await located(current)).toEqual([])
  })

  it.each([
    '  loader: async ({ context: { queryClient } }) => { await queryClient.ensureQueryData(options) },',
    '  beforeLoad: ({ context }) => context.queryClient.ensureQueryData(options),',
  ])('reports ensureQueryData: %s', async (loader) => {
    expect(await located(route(loader))).toHaveLength(1)
  })

  it.each([
    '  loader: ({ context: { queryClient } }) => queryClient.infiniteQuery(options),',
    '  loader: ({ context }) => router.prefetchQuery(options),',
    '  loader: ({ context }) => context.queryClient.fetchQuery(options),',
  ])('allows the documented calls and other clients: %s', async (loader) => {
    expect(await located(route(loader))).toEqual([])
  })
})
