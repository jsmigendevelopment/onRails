import { existsSync, readFileSync, statSync } from 'node:fs'

import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// The worked example for local/d1-bind-limit (#3304, slice 2). It expands the example's BINDINGS
// marker to 100 explicit arguments, counts each snippet's bind arguments before linting, then
// replays both snippets through the installed pack config at the path the example names.
const example = 'scripts/lint/examples/bind-count.md'
const reference = '../../.agents/skills/stack-tanstack-start/references/code-rules.md'
const rule = 'local/d1-bind-limit'
const target = 'src/modules/notes/server/notes.repository.drizzle.ts'
const outside = 'scripts/bind-count-probe.ts'

const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const text = readFileSync(example, 'utf8')

const bindings = Array.from({ length: 100 }, (_, i) => `ids[${i}]`)

/** The body of the one fenced block whose info string is `ts <label>`, with BINDINGS expanded. */
function snippet(label: 'works' | 'breaks') {
  const blocks = [...text.matchAll(new RegExp('^```ts ' + label + '\\n([\\s\\S]*?)^```$', 'gm'))]
  expect(blocks).toHaveLength(1)
  const body = blocks[0]?.[1] ?? ''
  expect(body.split('BINDINGS')).toHaveLength(2)
  return body.replace('BINDINGS', bindings.join(', '))
}

type Node = { type?: string; [key: string]: unknown }

/** The argument counts of every `prepare(...).bind(...)` call, read from the parsed code. */
function bindCounts(code: string) {
  const counts: number[] = []
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) return node.forEach(walk)
    const n = node as Node
    const callee = n.callee as Node | undefined
    const object = callee?.object as Node | undefined
    const inner = object?.callee as Node | undefined
    if (
      n.type === 'CallExpression' &&
      (callee?.property as Node | undefined)?.name === 'bind' &&
      (inner?.property as Node | undefined)?.name === 'prepare'
    )
      counts.push((n.arguments as unknown[]).length)
    for (const [key, value] of Object.entries(n)) if (key !== 'parent') walk(value)
  }
  walk(tseslint.parser.parseForESLint(code).ast)
  return counts
}

async function reports(code: string, filePath = target) {
  const [result] = await eslint.lintText(code, { filePath })
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === rule)
    .map((m) => ({ line: m.line, column: m.column, message: m.message }))
}

describe('the example cites the real rule, path and evidence', () => {
  it('names a rule that is on at error for the named path, which lint does not ignore', async () => {
    expect(text).toContain(`\`${rule}\``)
    expect(text).toContain(`\`${target}\``)
    expect(await eslint.isPathIgnored(target)).toBe(false)
    const config = (await eslint.calculateConfigForFile(target)) as { rules?: Record<string, unknown> }
    expect(config.rules?.[rule]).toEqual([2])
  })

  it('points only at files that exist, and the replay command runs this test', () => {
    for (const file of ['eslint.config.js', 'eslint-rules.js', target, 'scripts/lint/d1-bind-limit.test.ts'])
      expect([file, text.includes(`\`${file}\``), existsSync(file)]).toEqual([file, true, true])
    expect(text).toContain('pnpm exec vitest run scripts/lint/lean-bind-count.test.ts')
  })

  it('is smaller than the full code rules reference', () => {
    expect(Buffer.byteLength(text)).toBeLessThan(statSync(reference).size)
  })
})

describe('AC-3304-2: the two snippets replay against the installed config', () => {
  const works = snippet('works')
  const breaks = snippet('breaks')

  it('generates 100 and 101 explicit bindings before linting', () => {
    expect(new Set(bindings).size).toBe(100)
    expect(bindCounts(works)).toEqual([100])
    expect(bindCounts(breaks)).toEqual([101])
  })

  it('varies only the bind line, by one added argument', () => {
    const changed = breaks.split('\n').filter((line) => !works.split('\n').includes(line))
    expect(changed).toHaveLength(1)
    expect(breaks).toEqual(works.replace(bindings.join(', '), `${bindings.join(', ')}, ids[100]`))
  })

  it('passes the working snippet', async () => {
    expect(await reports(works)).toEqual([])
  })

  it('reports the breaking snippet once, at bind on the line the example names', async () => {
    const found = await reports(breaks)
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ line: 3, column: 65 })
    expect(text).toContain('(line 3, column 65)')
    expect(found[0]?.message).toMatch(/passes 101 parameters; D1 takes at most 100/)
  })

  it('stays quiet on the same breaking snippet outside src, where the rule is off', async () => {
    const config = (await eslint.calculateConfigForFile(outside)) as { rules?: Record<string, unknown> }
    expect(config.rules?.[rule]).toBeUndefined()
    expect(await reports(breaks, outside)).toEqual([])
  })
})
