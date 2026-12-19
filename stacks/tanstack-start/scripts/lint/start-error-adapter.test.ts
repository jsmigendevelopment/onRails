import { readFileSync } from 'node:fs'

import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// The stack skill's Gotcha 18, proved through the real config on a pair of createStart() configs:
// one registers appErrorAdapter beside another adapter and one lists only the other adapter
// (a rule that flags both, or neither, fails).
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const file = 'src/start.ts'
const rule = 'local/start-error-adapter'

const start = (adapters: string) =>
  `import { createStart } from '@tanstack/react-start'\n\nimport { appErrorAdapter } from '@/lib/app-error-adapter'\nimport { otherAdapter } from '@/lib/other-adapter'\n\nvoid appErrorAdapter\n\nexport const startInstance = createStart(() => ({\n  serializationAdapters: [${adapters}],\n}))\n`

async function located(code: string) {
  const [result] = await eslint.lintText(code, { filePath: file })
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === rule)
    .map((m) => ({ ruleId: m.ruleId, line: m.line, column: m.column }))
}

describe('AC-2638-1: createStart() keeps appErrorAdapter in its serializationAdapters', () => {
  it('reports only the config that lists the other adapter alone, at its array', async () => {
    expect(await located(start('appErrorAdapter, otherAdapter'))).toEqual([])
    expect(await located(start('otherAdapter'))).toEqual([{ ruleId: rule, line: 9, column: 26 }])
  })

  it('passes the pack start.ts as it ships', async () => {
    expect(await located(readFileSync(file, 'utf8'))).toEqual([])
  })
})
