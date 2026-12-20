import { readFileSync, statSync } from 'node:fs'

import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// Replays the snippets of examples/router-client.md through the installed pack config, so the worked
// example can't drift from the rule it explains (#3298, slice 1).
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const file = 'src/router.tsx'
const rule = 'local/query-client-per-request'
const examplePath = 'scripts/lint/examples/router-client.md'
const example = readFileSync(examplePath, 'utf8')
const shipped = readFileSync(file, 'utf8')
const CLIENT_LINE = '  const queryClient = new QueryClient()'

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

/** The shipped router with its whole `new QueryClient({ ... })` statement moved above `getRouter()`. */
function shippedWithClientOutside() {
  const start = shipped.indexOf('  const queryClient = new QueryClient(')
  const end = shipped.indexOf('  const router = createRouter(')
  expect(start, 'the shipped router makes its client inside getRouter()').toBeGreaterThan(
    shipped.indexOf('export function getRouter()'),
  )
  expect(end).toBeGreaterThan(start)
  const block = shipped.slice(start, end)
  const dedented = block.replace(/^ {2}/gm, '')
  const rest = shipped.slice(0, start) + shipped.slice(end)
  const factory = rest.indexOf('/** One router and one QueryClient per request')
  return rest.slice(0, factory) + dedented + rest.slice(factory)
}

describe('AC-3298-1a: the example names the rule that applies at src/router.tsx', () => {
  it('names the rule, the file, the existing proof and this replay command', async () => {
    for (const text of [rule, file, 'scripts/lint/lint-rules.test.ts', 'AC-2592-1', 'eslint-rules.js'])
      expect(example).toContain(text)
    expect(example).toContain('pnpm exec vitest run scripts/lint/lean-router-client.test.ts')
    const config = (await eslint.calculateConfigForFile(file)) as { rules?: Record<string, unknown> }
    expect(config.rules?.[rule]).toEqual([2])
  })

  it('stays smaller than the full code rules reference', () => {
    const reference = '../../.agents/skills/stack-tanstack-start/references/code-rules.md'
    expect(statSync(examplePath).size).toBeLessThan(statSync(reference).size)
  })
})

describe('AC-3298-1b: the snippets replay and the check tells them apart', () => {
  it('passes the working snippet and reports the violating one once, at the moved `new QueryClient()`', async () => {
    expect(await located(passes)).toEqual([])
    const hit = at(fails, 'new QueryClient()')
    expect(await located(fails)).toEqual([{ ruleId: rule, ...hit }])
    expect(example).toContain(`at \`new QueryClient()\` on line ${hit.line}`)
  })

  it('the violating snippet only moves the client line out of the factory', () => {
    const passLines = passes.split('\n')
    const failLines = fails.split('\n')
    expect(passLines).toContain(CLIENT_LINE)
    expect(passLines.filter((l) => l !== CLIENT_LINE)).toEqual(
      failLines.filter((l) => l !== CLIENT_LINE.trim()),
    )
    expect(failLines.indexOf(CLIENT_LINE.trim())).toBeLessThan(
      failLines.indexOf('export function getRouter() {'),
    )
  })

  it('control: the pack router passes, and fails with its client moved out of getRouter(), at that line', async () => {
    expect(shipped.match(/new QueryClient\(/g)).toHaveLength(1)
    expect(await located(shipped)).toEqual([])
    const moved = shippedWithClientOutside()
    expect(moved.indexOf('new QueryClient(')).toBeLessThan(moved.indexOf('export function getRouter()'))
    expect(await located(moved)).toEqual([{ ruleId: rule, ...at(moved, 'new QueryClient(') }])
  })
})
