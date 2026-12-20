import { readFileSync, statSync } from 'node:fs'

import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// Replays the snippets of examples/router-jitless.md through the installed pack config, so the worked
// example can't drift from the rule it explains (#3305, slice 4).
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const file = 'src/router.tsx'
const rule = 'local/zod-jitless'
const examplePath = 'scripts/lint/examples/router-jitless.md'
const example = readFileSync(examplePath, 'utf8')
const shipped = readFileSync(file, 'utf8')

/** The body of the one ```tsx <tag> fence in the example. */
function snippet(tag: 'passes' | 'fails') {
  const blocks = [...example.matchAll(new RegExp('```tsx ' + tag + '\\n([\\s\\S]*?)```', 'g'))]
  expect(blocks, `exactly one \`\`\`tsx ${tag} block`).toHaveLength(1)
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

/** The lines of `passes` that `fails` lacks (both read as lists of lines). */
function removedLines() {
  const kept = fails.split('\n')
  const out: string[] = []
  let j = 0
  for (const line of passes.split('\n')) {
    if (kept[j] === line) j++
    else out.push(line)
  }
  expect(j, 'the failing snippet only removes lines').toBe(kept.length)
  return out.filter((line) => line.trim() !== '')
}

describe('AC-3305-4a: the example names the rule that applies at src/router.tsx', () => {
  it('names the rule, the file, the existing proof and this replay command', async () => {
    for (const text of [rule, file, 'scripts/lint/zod-jitless.test.ts', 'eslint-rules.zod-jitless.js'])
      expect(example).toContain(text)
    expect(example).toContain('pnpm exec vitest run scripts/lint/lean-router-jitless.test.ts')
    const config = (await eslint.calculateConfigForFile(file)) as { rules?: Record<string, unknown> }
    expect(config.rules?.[rule]).toEqual([2])
  })

  it('stays smaller than the full code rules reference', () => {
    const reference = '../../.agents/skills/stack-tanstack-start/references/code-rules.md'
    expect(statSync(examplePath).size).toBeLessThan(statSync(reference).size)
  })
})

describe('AC-3305-4b: the snippets replay and the check tells them apart', () => {
  it('passes the working snippet and reports the violating one once, at getRouter', async () => {
    expect(await located(passes)).toEqual([])
    expect(await located(fails)).toEqual([{ ruleId: rule, ...at(fails, 'getRouter()') }])
  })

  it('the violating snippet removes only the documented setting, as the pack router ships it', () => {
    const removed = removedLines()
    expect(removed).toHaveLength(1)
    expect(removed[0]).toMatch(/__zod_globalConfig.*\.jitless = true$/)
    expect(shipped).toContain(`\n${removed[0]}\n`)
  })

  it('control: the pack router passes, and fails with only that line removed', async () => {
    const [line] = removedLines()
    expect(await located(shipped)).toEqual([])
    const without = shipped.replace(`${line}\n`, '')
    expect(without).not.toContain('jitless')
    expect(await located(without)).toEqual([{ ruleId: rule, ...at(without, 'getRouter()') }])
  })
})
