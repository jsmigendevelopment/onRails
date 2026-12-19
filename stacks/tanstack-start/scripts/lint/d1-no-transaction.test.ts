import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// The stack skill's Gotcha 1 (D1 has no interactive transactions), proved through the real pack
// config the way lint-rules.test.ts proves its rules: a rule that never fires passes silently.
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const RULE = 'local/d1-no-transaction'
const D1_FILE = 'src/modules/notes/server/tx-probe.repository.drizzle.ts'
const MEMORY_FILE = 'src/modules/notes/server/tx-probe.repository.memory.ts'

async function hits(lines: string[], filePath = D1_FILE) {
  const code = `export async function probe(db: Db, a: Statement, b: Statement) {\n${lines.join('\n')}\n}\n`
  const [result] = await eslint.lintText(code, { filePath })
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === RULE)
    .map((m) => ({ rule: m.ruleId, line: m.line, column: m.column }))
}

describe('lint: a D1 repository never opens an interactive transaction', () => {
  it('AC-2588-1: flags only db.transaction, not db.batch or a single statement', async () => {
    const fixture = [
      '  await db.batch([a, b])',
      '  await db.transaction(async (tx) => {',
      '    await tx.run(a)',
      '  })',
      '  await db.run(a)',
    ]
    expect(await hits(fixture)).toEqual([{ rule: RULE, line: 3, column: 12 }])
  })

  it('leaves the memory fake alone', async () => {
    expect(await hits(['  await db.transaction(async () => {})'], MEMORY_FILE)).toEqual([])
  })
})
