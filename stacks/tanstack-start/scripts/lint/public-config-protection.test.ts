import { readFileSync } from 'node:fs'

import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

import { cases } from './server-fn-protection.fixtures.ts'
import { expected, RULE, run } from './server-fn-protection.run.ts'

// #3630 slice 2, AC-3: getPublicConfig is the one server function an anonymous caller may reach. It is
// declared by file and export, never by folder, and it hands out only the two public values it always
// did. Any other unguarded function, in that file or beside it, fails lint.
const file = 'src/server/public-config.functions.ts'
const shipped = readFileSync(file, 'utf8')
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })

type Node = { type: string; [key: string]: unknown }

/** Every node of `root`, depth first. */
function* walk(root: unknown): Generator<Node> {
  if (!root || typeof root !== 'object') return
  if (Array.isArray(root)) {
    for (const item of root) yield* walk(item)
    return
  }
  const node = root as Node
  if (typeof node.type === 'string') yield node
  for (const [key, value] of Object.entries(node)) if (key !== 'parent') yield* walk(value)
}

describe('AC-3630-3: only the declared public configuration is reachable without an actor', () => {
  it('the config declares exactly getPublicConfig in its file: no folder, glob or other export', async () => {
    const config = (await eslint.calculateConfigForFile(file)) as { rules: Record<string, unknown> }
    expect(config.rules[RULE]).toEqual([
      2,
      { public: [{ file: 'src/server/public-config.functions.ts', export: 'getPublicConfig' }] },
    ])
    // The same rule, with no exception, applies to a file beside it.
    const beside = (await eslint.calculateConfigForFile('src/server/other.functions.ts')) as typeof config
    expect(beside.rules[RULE]).toEqual(config.rules[RULE])
  })

  it('the shipped public-config.functions.ts passes', async () => {
    const [result] = await eslint.lintText(shipped, { filePath: file })
    expect((result?.messages ?? []).filter((m) => m.ruleId === RULE)).toEqual([])
  })

  it('hands out only authEnabled and turnstileSiteKey, with no middleware or input', () => {
    const { ast } = tseslint.parser.parseForESLint(shipped, { sourceType: 'module', range: true })
    const exports = [...walk(ast)].filter((n) => n.type === 'ExportNamedDeclaration')
    expect(exports).toHaveLength(1)
    const calls = [...walk(ast)].filter((n) => n.type === 'CallExpression')
    const segment = (c: Node) => {
      const callee = c.callee as Node
      return callee.type === 'MemberExpression' ? ((callee.property as Node).name as string) : undefined
    }
    expect(calls.map(segment).filter(Boolean)).toEqual(['handler'])
    const handler = calls.find((c) => segment(c) === 'handler')!
    const [fn] = handler.arguments as Node[]
    expect(fn?.type).toBe('ArrowFunctionExpression')
    expect(fn?.params).toEqual([])
    const body = fn?.body as Node
    expect(body.type).toBe('ObjectExpression')
    const keys = (body.properties as Node[]).map((p) => ((p as { key: Node }).key.name as string) ?? p.type)
    expect(keys).toEqual(['authEnabled', 'turnstileSiteKey'])
  })

  it('an undeclared public function fails, in the declared file and beside it', async () => {
    const results = await run()
    const want = expected()
    const failing = cases.filter((c) => c.group === 'public' && c.fails.length)
    expect(failing.map((c) => c.file)).toEqual([file, 'src/server/other-config.functions.ts'])
    for (const c of cases.filter((f) => f.group === 'public'))
      expect(
        results.find((r) => r.name === c.name),
        c.name,
      ).toEqual(want.find((r) => r.name === c.name))
  })
})
