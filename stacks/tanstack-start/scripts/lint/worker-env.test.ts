import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// Gotcha 2 in the stack skill, proved through the real config: a rule that is not wired in, or
// one that fires on every read, fails here. The binding is a dummy; the rule reads syntax only.
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const RULE = 'local/worker-env-in-handler'
const file = 'src/server/probe-binding.ts'

async function ruleHits(code: string) {
  const [result] = await eslint.lintText(code, { filePath: file })
  return (result?.messages ?? []).filter((m) => m.ruleId === RULE)
}

// The acceptance fixture: one import, the same binding read at module scope (line 3, column 22) and in a handler.
const paired = [
  "import { env } from 'cloudflare:workers'",
  '',
  'export const early = env.PROBE_BINDING',
  '',
  'export function handler() {',
  '  return env.PROBE_BINDING',
  '}',
  '',
].join('\n')

describe('lint: Worker bindings are read inside a handler, never at module scope', () => {
  it('AC-2589-1: reports only the module-scope read of the paired fixture', async () => {
    const hits = await ruleHits(paired)
    expect(hits.map((m) => ({ rule: m.ruleId, line: m.line, column: m.column }))).toEqual([
      { rule: RULE, line: 3, column: 22 },
    ])
  })

  it.each([
    ["import { env } from 'cloudflare:workers'", 'const { PROBE_BINDING } = env'],
    ["import { env as bindings } from 'cloudflare:workers'", 'export const db = bindings.PROBE_BINDING'],
    ["import * as workers from 'cloudflare:workers'", 'export const db = workers.env.PROBE_BINDING'],
  ])('reports a module-scope read: %s', async (line, read) => {
    expect(await ruleHits(`${line}\n\n${read}\n`)).toHaveLength(1)
  })

  it.each([
    "import { env } from 'cloudflare:workers'\n",
    "import { env } from 'cloudflare:workers'\n\nexport const read = () => env.PROBE_BINDING\n",
    "import { env } from 'cloudflare:workers'\n\nexport const read = createServerOnlyFn(() => env.PROBE_BINDING)\n",
    "import { env } from 'cloudflare:workers'\n\nexport const api = { fetch() { return env.PROBE_BINDING } }\n",
    "import * as workers from 'cloudflare:workers'\n\nexport function read() { return workers.env.PROBE_BINDING }\n",
    "import { env } from './probe-config'\n\nexport const db = env.PROBE_BINDING\n",
  ])('allows the import and deferred reads: %s', async (code) => {
    expect(await ruleHits(code)).toEqual([])
  })
})
