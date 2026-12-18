import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// Gotcha 33 of the stack skill, as a lint rule: an /api/v1 route without `ANY: methodNotAllowed(...)`
// answers other methods with the HTML shell and 200. Each probe runs through the real config, so a
// rule that is disconnected, or that fires on every route, fails here.
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const RULE = 'local/api-route-any'

async function ruleHits(code: string, filePath: string) {
  const [result] = await eslint.lintText(code, { filePath })
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === RULE)
    .map((m) => ({ rule: m.ruleId, line: m.line, column: m.column }))
}

const route = (path: string, handlers: string, extra = '') =>
  [
    "import { createFileRoute } from '@tanstack/react-router'",
    '',
    "import { methodNotAllowed } from '@/lib/http'",
    '',
    `export const Route = createFileRoute('${path}')({`,
    extra,
    '  server: {',
    '    handlers: {',
    "      GET: () => new Response('ok'),",
    handlers,
    '    },',
    '  },',
    '})',
    '',
  ].join('\n')

const WITH_FALLBACK = "      ANY: methodNotAllowed('GET'),"
const API = 'src/routes/api/v1/probe.ts'
const PAGE = 'src/routes/probe.tsx'
const page = (handlers: string) => route('/probe', handlers, '  component: () => null,')

describe('AC-2594-1: only an API route missing the methodNotAllowed fallback gets a diagnostic', () => {
  it('reports the API route without the fallback, at its handlers', async () => {
    expect(await ruleHits(route('/api/v1/probe', ''), API)).toEqual([{ rule: RULE, line: 8, column: 5 }])
  })

  it('accepts the API route with the fallback', async () => {
    expect(await ruleHits(route('/api/v1/probe', WITH_FALLBACK), API)).toEqual([])
  })

  it('leaves a page route alone, with or without the fallback', async () => {
    expect(await ruleHits(page(''), PAGE)).toEqual([])
    expect(await ruleHits(page(WITH_FALLBACK), PAGE)).toEqual([])
  })

  it.each([
    ['an ANY that is not methodNotAllowed', "      ANY: () => new Response('ok'),"],
    ['a quoted ANY key that is not methodNotAllowed', "      'ANY': () => new Response('ok'),"],
  ])('reports %s', async (_, handlers) => {
    expect(await ruleHits(route('/api/v1/probe', handlers), API)).toEqual([
      { rule: RULE, line: 8, column: 5 },
    ])
  })

  it('accepts the real /api/v1 routes in the pack', async () => {
    const results = await eslint.lintFiles(['src/routes/api/v1/**/*.ts'])
    expect(results.length).toBeGreaterThan(0)
    expect(results.flatMap((r) => r.messages).filter((m) => m.ruleId === RULE)).toEqual([])
  })
})
