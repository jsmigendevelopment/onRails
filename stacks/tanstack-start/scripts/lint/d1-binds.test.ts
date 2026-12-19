import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// The stack skill's Gotcha 9 (D1 throws on an undefined bind), proved through the real pack
// config the way lint-rules.test.ts proves its rules: a rule that never fires passes silently.
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const RULE = 'local/d1-bind-no-undefined'
const FILE = 'src/modules/notes/server/d1-bind-probe.ts'

async function hits(lines: string[]) {
  const code = `export function probe(db: D1Database, run: () => void) {\n${lines.join('\n')}\n}\n`
  const [result] = await eslint.lintText(code, { filePath: FILE })
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === RULE)
    .map((m) => ({ rule: m.ruleId, line: m.line, column: m.column }))
}

describe('lint: a D1 bind never takes undefined', () => {
  it('AC-2591-1: flags only the undefined D1 bind, not null or a function bind', async () => {
    const fixture = [
      "  void db.prepare('SELECT ?').bind(undefined)",
      "  void db.prepare('SELECT ?').bind(null)",
      '  void run.bind(undefined)',
    ]
    expect(await hits(fixture)).toEqual([{ rule: RULE, line: 2, column: 36 }])
  })

  it('flags void 0 and a bind on a statement kept in a const', async () => {
    const fixture = [
      "  const statement = db.prepare('SELECT ?, ?')",
      '  void statement.bind(1, void 0)',
      "  void db.prepare('SELECT ?').bind(void 0)",
    ]
    expect(await hits(fixture)).toEqual([
      { rule: RULE, line: 3, column: 26 },
      { rule: RULE, line: 4, column: 36 },
    ])
  })
})
