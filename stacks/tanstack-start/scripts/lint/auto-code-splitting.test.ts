import { readFileSync } from 'node:fs'

import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// The stack skill's "code splitting is automatic", proved through the real config: Start strips
// `autoCodeSplitting`, so the option on tanstackStart() is flagged, and nothing else is.
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const file = 'vite.config.ts'
const rule = 'local/start-no-auto-code-splitting'

const config = (plugins: string) =>
  `import { tanstackRouter } from '@tanstack/router-plugin/vite'\nimport { tanstackStart } from '@tanstack/react-start/plugin/vite'\nimport { defineConfig } from 'vite'\n\nvoid tanstackRouter\n\nexport default defineConfig({\n  plugins: [\n${plugins}\n  ],\n})\n`

async function located(code: string) {
  const [result] = await eslint.lintText(code, { filePath: file })
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === rule)
    .map((m) => ({ ruleId: m.ruleId, line: m.line, column: m.column }))
}

async function messages(code: string) {
  const [result] = await eslint.lintText(code, { filePath: file })
  return (result?.messages ?? []).filter((m) => m.ruleId === rule).map((m) => m.message)
}

describe('AC-12182024-1: an explicit autoCodeSplitting on tanstackStart() is flagged', () => {
  it('reports the option on the direct call, at the property, naming the fix', async () => {
    const code = config('    tanstackStart({ autoCodeSplitting: true }),')
    expect(await located(code)).toEqual([{ ruleId: rule, line: 9, column: 21 }])
    expect((await messages(code))[0]).toMatch(/Start strips it.*Remove it/)
  })

  it('reports the option under the router key too', async () => {
    const code = config('    tanstackStart({ router: { autoCodeSplitting: false } }),')
    expect(await located(code)).toEqual([{ ruleId: rule, line: 9, column: 31 }])
  })
})

describe('AC-12182024-2: the shipped config and look-alikes report nothing', () => {
  it('runs the rule as an error on vite.config.ts', async () => {
    const enabled = (await eslint.calculateConfigForFile(file)) as { rules: Record<string, unknown> }
    expect(enabled.rules[rule]).toEqual([2])
  })

  it('passes the pack vite.config.ts as it ships', async () => {
    expect(await located(readFileSync(file, 'utf8'))).toEqual([])
  })

  it('passes the router plugin and a plain object with the same option name', async () => {
    const lookAlikes = config(
      '    tanstackRouter({ autoCodeSplitting: true }),\n    tanstackStart(),\n    { name: "x", autoCodeSplitting: true },',
    )
    expect(await located(lookAlikes)).toEqual([])
  })
})
