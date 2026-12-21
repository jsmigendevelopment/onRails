import { readFileSync } from 'node:fs'

import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

import { cases } from './server-fn-protection.fixtures.ts'
import { at, expected, RULE, run } from './server-fn-protection.run.ts'

// #3630 slice 2, AC-1: the actor guard, proved through the real config. Each fixture in
// server-fn-protection.fixtures.ts names where the rule must report; a rule that is not wired up,
// that matches the guard by name alone, or that lets work run before the guard fails here.
const results = await run()
const want = expected()
const found = (name: string) => results.find((r) => r.name === name)
const wanted = (name: string) => want.find((r) => r.name === name)

describe('AC-3630-1: a server function without its actor guard fails lint at the offending expression', () => {
  for (const c of cases.filter((f) => f.group === 'actor')) {
    it(c.name, () => {
      expect(found(c.name)).toEqual(wanted(c.name))
    })
  }

  it('fails at least one fixture of each kind: no middleware, no guard, work first, look-alikes', () => {
    const ids = cases.filter((c) => c.group === 'actor').flatMap((c) => c.fails.map((f) => f.messageId))
    for (const id of ['noActor', 'missing', 'before', 'notGuard', 'shape']) expect(ids).toContain(id)
  })
})

describe('AC-3630-1: the messages carry an example repair', () => {
  const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
  it('the no-actor message names withActor, asActor and the public list', async () => {
    const c = cases.find((f) => f.name === 'actor: no middleware at all fails at createServerFn')!
    const [result] = await eslint.lintText(c.code, {
      filePath: 'src/modules/notes/server/probe.functions.ts',
    })
    const [message] = (result?.messages ?? []).filter((m) => m.ruleId === RULE)
    expect(message?.message).toMatch(/withActor.*asActor/)
    expect(message?.message).toContain(
      '.middleware([withActor]).handler(({ data, context }) => asActor(context.actor',
    )
    expect(message?.message).toMatch(/`public` list in eslint\.config\.js, by file and export/)
    expect({ line: message?.line, column: message?.column }).toEqual(
      at(c.code, "createServerFn({ method: 'GET' })"),
    )
  })
})

describe("AC-3630-1: the pack's shipped server functions pass", () => {
  it('notes.functions.ts has no report', async () => {
    const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
    const file = 'src/modules/notes/server/notes.functions.ts'
    const [result] = await eslint.lintText(readFileSync(file, 'utf8'), { filePath: file })
    expect((result?.messages ?? []).filter((m) => m.ruleId === RULE)).toEqual([])
  })
})
