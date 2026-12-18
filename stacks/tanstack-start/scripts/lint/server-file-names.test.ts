import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// Gotcha 28 in the stack skill, proved through the real config: a server file named `*.client.*`
// is browser-only code to Start, while a UI component may keep the suffix. Probes are text, so
// the type-aware rules are off, as in lint-rules.test.ts.
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const RULE = 'check-file/filename-blocklist'
const code = 'export const probe = 1\n'

async function nameHits(filePath: string) {
  const [result] = await eslint.lintText(code, { filePath })
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === RULE)
    .map(({ ruleId, line, column, message }) => ({ ruleId, line, column, message }))
}

describe('lint: server files never use the browser-only *.client.* suffix', () => {
  it('AC-2593-1: only the server file with the browser suffix gets a diagnostic', async () => {
    const serverClient = await nameHits('src/modules/billing/server/billing.client.ts')
    expect(serverClient).toEqual([
      { ruleId: RULE, line: 1, column: 1, message: expect.stringContaining('gotcha 28') as string },
    ])
    expect(serverClient[0]?.message).toContain('"billing.client.ts"')
    expect(await nameHits('src/modules/billing/server/billing.adapter.ts')).toEqual([])
    expect(await nameHits('src/modules/billing/ui/widget.client.ts')).toEqual([])
  })

  it('refuses the suffix in the app server folder too', async () => {
    expect(await nameHits('src/server/stripe.client.ts')).toHaveLength(1)
  })
})
