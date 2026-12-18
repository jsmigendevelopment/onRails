import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// The stack skill's "Routes, search params and server data", proved through the real config: a
// module's search.ts ships in the entry chunk, so it may not import Zod at runtime, while the
// module's server schemas keep it. Probes are text, so the type-aware rules are off, as in
// lint-rules.test.ts.
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const RULE = '@typescript-eslint/no-restricted-imports'
const parser = 'src/modules/notes/search.ts'
const schemas = 'src/modules/notes/schemas.ts'

async function located(code: string, filePath: string) {
  const [result] = await eslint.lintText(code, { filePath })
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === RULE)
    .map(({ ruleId, line, column }) => ({ ruleId, line, column }))
}

describe('lint: route search parsers stay free of runtime schema libraries', () => {
  it('AC-2632-1: only the search parser import of zod/mini gets a diagnostic', async () => {
    const code = "import * as z from 'zod/mini'\n\nexport const probe = z\n"
    expect(await located(code, parser)).toEqual([{ ruleId: RULE, line: 1, column: 1 }])
    expect(await located(code, schemas)).toEqual([])
  })

  it('refuses plain zod at runtime in a search parser', async () => {
    expect(await located("import { z } from 'zod'\n\nexport const probe = z\n", parser)).toHaveLength(1)
  })

  it('allows type-only imports from zod in a search parser', async () => {
    const typeOnly = "import type { ZodType } from 'zod'\n\nexport type Probe = ZodType\n"
    expect(await located(typeOnly, parser)).toEqual([])
  })
})
