import { readFileSync, statSync } from 'node:fs'

import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// Replays the snippets of examples/start-adapter.md through the installed pack config, so the worked
// example can't drift from the rule it explains (#3305, slice 1).
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const file = 'src/start.ts'
const rule = 'local/start-error-adapter'
const examplePath = 'scripts/lint/examples/start-adapter.md'
const example = readFileSync(examplePath, 'utf8')
const shipped = readFileSync(file, 'utf8')

/** The body of the one ```ts <tag> fence in the example. */
function snippet(tag: 'passes' | 'fails') {
  const blocks = [...example.matchAll(new RegExp('```ts ' + tag + '\\n([\\s\\S]*?)```', 'g'))]
  expect(blocks, `exactly one \`\`\`ts ${tag} block`).toHaveLength(1)
  return blocks[0]![1]!
}

const passes = snippet('passes')
const fails = snippet('fails')

async function located(code: string) {
  const [result] = await eslint.lintText(code, { filePath: file })
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === rule)
    .map((m) => ({ ruleId: m.ruleId, line: m.line, column: m.column }))
}

/** 1-based line and column of `needle` in `code`. */
function at(code: string, needle: string) {
  const before = code.slice(0, code.indexOf(needle)).split('\n')
  return { line: before.length, column: before.at(-1)!.length + 1 }
}

/** Where the rule reports: the opening bracket of the serializationAdapters array. */
const arrayOf = (code: string) => {
  const p = at(code, 'serializationAdapters: [')
  return { ruleId: rule, line: p.line, column: p.column + 'serializationAdapters: '.length }
}

describe('AC-3305-1a: the example names the rule that applies at src/start.ts', () => {
  it('names the rule, the file, the existing proof and this replay command', async () => {
    for (const text of [
      rule,
      file,
      'scripts/lint/start-error-adapter.test.ts',
      'eslint-rules.start-adapters.js',
    ])
      expect(example).toContain(text)
    expect(example).toContain('pnpm exec vitest run scripts/lint/lean-start-adapter.test.ts')
    const config = (await eslint.calculateConfigForFile(file)) as { rules?: Record<string, unknown> }
    expect(config.rules?.[rule]).toEqual([2])
  })

  it('stays smaller than the full code rules reference', () => {
    const reference = '../../.agents/skills/stack-tanstack-start/references/code-rules.md'
    expect(statSync(examplePath).size).toBeLessThan(statSync(reference).size)
  })
})

describe('AC-3305-1b: the snippets replay and the check tells them apart', () => {
  it('passes the working snippet and reports the violating one once, at the array', async () => {
    expect(await located(passes)).toEqual([])
    expect(await located(fails)).toEqual([arrayOf(fails)])
  })

  it('the violating snippet removes only appErrorAdapter and keeps the second adapter', () => {
    const a = passes.split('\n')
    const b = fails.split('\n')
    expect(b).toHaveLength(a.length)
    const changed = a.flatMap((line, i) => (line === b[i] ? [] : [i]))
    expect(changed).toHaveLength(1)
    const i = changed[0]!
    expect(a[i]).toMatch(/serializationAdapters: \[appErrorAdapter, (\w+)\]/)
    const second = /serializationAdapters: \[appErrorAdapter, (\w+)\]/.exec(a[i]!)![1]!
    expect(b[i]).toBe(a[i]!.replace('appErrorAdapter, ', ''))
    expect(b[i]).toContain(`[${second}]`)
  })

  it('control: the shipped start.ts passes, and fails with appErrorAdapter swapped for a second adapter', async () => {
    expect(shipped.match(/serializationAdapters: \[appErrorAdapter\]/g)).toHaveLength(1)
    expect(await located(shipped)).toEqual([])
    const swapped = shipped.replace(
      'serializationAdapters: [appErrorAdapter]',
      'serializationAdapters: [moneyAdapter]',
    )
    expect(await located(swapped)).toEqual([arrayOf(swapped)])
  })
})
