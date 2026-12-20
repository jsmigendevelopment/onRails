import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { ESLint, type Linter } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// Replays the two snippets in examples/write-batch.md through the installed pack config, so the
// worked example for local/d1-no-transaction cannot drift from the rule it explains.
const RULE = 'local/d1-no-transaction'
const D1_FILE = 'src/modules/notes/server/notes.repository.drizzle.ts'
const MEMORY_FILE = 'src/modules/notes/server/notes.repository.memory.ts'
const EXAMPLE = join(import.meta.dirname, 'examples', 'write-batch.md')
const CODE_RULES = '.agents/skills/stack-tanstack-start/references/code-rules.md'

const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const markdown = readFileSync(EXAMPLE, 'utf8')

function snippet(tag: 'working' | 'violating') {
  const match = new RegExp(String.raw`\`\`\`ts ${tag}\n([\s\S]*?)\`\`\``).exec(markdown)
  if (!match?.[1]) throw new Error(`examples/write-batch.md has no \`\`\`ts ${tag} block`)
  return match[1]
}

async function hits(code: string, filePath = D1_FILE) {
  const [result] = await eslint.lintText(code, { filePath })
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === RULE)
    .map((m) => ({ line: m.line, column: m.column, call: code.split('\n')[m.line - 1]?.trim() }))
}

/** Looks upward from the pack for the stack skill's code rules reference. */
function codeRulesReference() {
  for (let dir = process.cwd(); ; dir = dirname(dir)) {
    const file = join(dir, CODE_RULES)
    if (existsSync(file)) return file
    if (dirname(dir) === dir) throw new Error(`no ${CODE_RULES} above ${process.cwd()}`)
  }
}

describe('example: a Notes repository groups related writes with db.batch', () => {
  it('the rule is on as an error at the Notes D1 repository path, and off for the memory fake', async () => {
    const d1 = (await eslint.calculateConfigForFile(resolve(D1_FILE))) as Linter.Config
    const memory = (await eslint.calculateConfigForFile(resolve(MEMORY_FILE))) as Linter.Config
    expect(d1.rules?.[RULE]).toEqual([2])
    expect(memory.rules?.[RULE]).toBeUndefined()
  })

  it('the working snippet uses db.batch and passes the rule', async () => {
    const code = snippet('working')
    expect(code).toContain('db.batch([')
    expect(await hits(code)).toEqual([])
  })

  it('the violating snippet changes only the batch to a transaction, and the rule names that call', async () => {
    const working = snippet('working').split('\n')
    const violating = snippet('violating').split('\n')
    const batchAt = working.findIndex((l) => l.includes('db.batch(['))
    const txAt = violating.findIndex((l) => l.includes('db.transaction('))
    // Everything before the grouped writes and the closing brace of the function are identical.
    expect(txAt).toBe(batchAt)
    expect(violating.slice(0, txAt)).toEqual(working.slice(0, batchAt))
    expect(violating.slice(-2)).toEqual(working.slice(-2))

    expect(await hits(snippet('violating'))).toEqual([
      { line: txAt + 1, column: 12, call: 'await db.transaction(async (tx) => {' },
    ])
  })

  it('the memory fake is not a D1 adapter, so the same transaction passes there', async () => {
    expect(await hits(snippet('violating'), MEMORY_FILE)).toEqual([])
  })

  it('the example is smaller than the full code rules reference', () => {
    expect(Buffer.byteLength(markdown)).toBeLessThan(readFileSync(codeRulesReference()).byteLength)
  })
})
