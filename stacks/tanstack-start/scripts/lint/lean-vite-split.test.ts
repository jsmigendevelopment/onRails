import { readFileSync, statSync } from 'node:fs'

import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// Replays the snippets of examples/vite-split.md through the installed pack config, so the worked
// example can't drift from the rule it explains (#3305, slice 3).
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const file = 'vite.config.ts'
const rule = 'local/start-no-auto-code-splitting'
const examplePath = 'scripts/lint/examples/vite-split.md'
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

describe('AC-3305-3a: the example names the rule that applies at vite.config.ts', () => {
  it('names the rule, the file, the existing proof and this replay command', async () => {
    for (const text of [
      rule,
      file,
      'scripts/lint/auto-code-splitting.test.ts',
      'eslint-rules.start-config.js',
    ])
      expect(example).toContain(text)
    expect(example).toContain('pnpm exec vitest run scripts/lint/lean-vite-split.test.ts')
    const config = (await eslint.calculateConfigForFile(file)) as { rules?: Record<string, unknown> }
    expect(config.rules?.[rule]).toEqual([2])
  })

  it('stays smaller than the full code rules reference', () => {
    const reference = '../../.agents/skills/stack-tanstack-start/references/code-rules.md'
    expect(statSync(examplePath).size).toBeLessThan(statSync(reference).size)
  })
})

describe('AC-3305-3b: the snippets replay and the check tells them apart', () => {
  it('passes the call with the option omitted and reports the explicit option once, at the property', async () => {
    expect(await located(passes)).toEqual([])
    expect(await located(fails)).toEqual([{ ruleId: rule, ...at(fails, 'autoCodeSplitting') }])
  })

  it('the violating snippet only supplies the option on the tanstackStart() call', () => {
    const a = passes.split('\n')
    const b = fails.split('\n')
    expect(b).toHaveLength(a.length)
    const changed = a.flatMap((line, i) => (line === b[i] ? [] : [i]))
    expect(changed).toHaveLength(1)
    const i = changed[0]!
    expect(a[i]).toContain('tanstackStart()')
    expect(b[i]).toBe(a[i]!.replace('tanstackStart()', 'tanstackStart({ autoCodeSplitting: true })'))
  })

  it('control: the shipped vite.config.ts passes, and fails with only the option added', async () => {
    expect(shipped.match(/tanstackStart\(\)/g)).toHaveLength(1)
    expect(await located(shipped)).toEqual([])
    const withOption = shipped.replace('tanstackStart()', 'tanstackStart({ autoCodeSplitting: true })')
    expect(await located(withOption)).toEqual([{ ruleId: rule, ...at(withOption, 'autoCodeSplitting') }])
  })
})
