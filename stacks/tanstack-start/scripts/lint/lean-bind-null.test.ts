import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { ESLint, type Linter } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// Replays the two snippets in examples/bind-null.md through the installed pack config, so the
// worked example for local/d1-bind-no-undefined cannot drift from the rule it explains (#3304, slice 1).
const RULE = 'local/d1-bind-no-undefined'
const D1_FILE = 'src/modules/notes/server/notes.repository.drizzle.ts'
const EXAMPLE = join(import.meta.dirname, 'examples', 'bind-null.md')
const CODE_RULES = '.agents/skills/stack-tanstack-start/references/code-rules.md'

const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const markdown = readFileSync(EXAMPLE, 'utf8')

function snippet(tag: 'working' | 'violating') {
  const match = new RegExp(String.raw`\`\`\`ts ${tag}\n([\s\S]*?)\`\`\``).exec(markdown)
  if (!match?.[1]) throw new Error(`examples/bind-null.md has no \`\`\`ts ${tag} block`)
  return match[1]
}

async function hits(code: string) {
  const [result] = await eslint.lintText(code, { filePath: D1_FILE })
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === RULE)
    .map((m) => ({ line: m.line, column: m.column }))
}

/** Looks upward from the pack for the stack skill's code rules reference. */
function codeRulesReference() {
  for (let dir = process.cwd(); ; dir = dirname(dir)) {
    const file = join(dir, CODE_RULES)
    if (existsSync(file)) return file
    if (dirname(dir) === dir) throw new Error(`no ${CODE_RULES} above ${process.cwd()}`)
  }
}

describe('example: a Notes repository statement binds null for an optional value', () => {
  it('names the rule and path, and the rule is on as an error at that path', async () => {
    expect(markdown).toContain(`\`${RULE}\``)
    expect(markdown).toContain(`\`${D1_FILE}\``)
    expect(existsSync(D1_FILE)).toBe(true)
    const config = (await eslint.calculateConfigForFile(resolve(D1_FILE))) as Linter.Config
    expect(config.rules?.[RULE]).toEqual([2])
  })

  it('cites existing proof that exists, and a replay command that runs this test', () => {
    for (const file of ['eslint.config.js', 'eslint-rules.js', 'scripts/lint/d1-binds.test.ts'])
      expect([file, markdown.includes(`\`${file}\``), existsSync(file)]).toEqual([file, true, true])
    expect(markdown).toContain('pnpm exec vitest run scripts/lint/lean-bind-null.test.ts')
  })

  it('the two snippets differ only in the optional argument', () => {
    const working = snippet('working')
    const violating = snippet('violating')
    expect(working).toContain('statement.bind(null, id)')
    expect(working.replace('bind(null, id)', 'bind(undefined, id)')).toEqual(violating)
  })

  it('AC-3304-1: passes the null snippet and flags only the undefined bind in the other', async () => {
    expect(await hits(snippet('working'))).toEqual([])
    expect(await hits(snippet('violating'))).toEqual([{ line: 3, column: 24 }])
    expect(markdown).toContain('(line 3, column 24 of the')
  })

  it('leaves the ordinary function bind alone in both snippets', async () => {
    for (const tag of ['working', 'violating'] as const) {
      const lines = snippet(tag).split('\n')
      expect(lines[3]).toBe('  run.bind(undefined)()')
      expect((await hits(snippet(tag))).filter((h) => h.line === 4)).toEqual([])
    }
  })

  it('the example is smaller than the full code rules reference', () => {
    expect(Buffer.byteLength(markdown)).toBeLessThan(readFileSync(codeRulesReference()).byteLength)
  })
})
