import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// The D1 parameter budget (the stack skill's Gotcha 9), proved through the real config, the same
// way as lint-rules.test.ts: a rule that never fires, or fires on both statements, fails here.
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })

const rule = 'local/d1-bind-limit'
const file = 'src/modules/notes/server/notes.repository.d1.ts'
const values = (count: number) => Array.from({ length: count }, (_, i) => i).join(', ')

const located = async (code: string) =>
  ((await eslint.lintText(code, { filePath: file }))[0]?.messages ?? [])
    .filter((m) => m.ruleId === rule)
    .map((m) => ({ ruleId: m.ruleId, line: m.line, column: m.column }))

describe('AC-2636-1: a D1 statement binds at most 100 parameters', () => {
  it('reports only the bind with 101 written-out arguments, at `bind`', async () => {
    const code = [
      'export function probe(db: D1Database, sql: string) {',
      `  const atLimit = db.prepare(sql).bind(${values(100)})`,
      `  const over = db.prepare(sql).bind(${values(101)})`,
      '  return [atLimit, over]',
      '}',
      '',
    ].join('\n')
    expect(await located(code)).toEqual([{ ruleId: rule, line: 3, column: 32 }])
  })

  it('leaves a spread to the caller, and ignores a bind that is not on prepare()', async () => {
    const code = [
      'export function probe(db: D1Database, sql: string, rows: number[], fn: () => void) {',
      `  const spread = db.prepare(sql).bind(...rows, ${values(101)})`,
      `  const other = fn.bind(${values(101)})`,
      '  return [spread, other]',
      '}',
      '',
    ].join('\n')
    expect(await located(code)).toEqual([])
  })
})
