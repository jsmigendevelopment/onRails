import { readFileSync } from 'node:fs'

import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// The stack skill's gotcha 19, proved through the real config on the shipped router and on copies
// of it with the jitless line removed or set to false (a rule that never fires, or fires on both, fails here).
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const file = 'src/router.tsx'
const rule = 'local/zod-jitless'
const shipped = readFileSync(file, 'utf8')
const JITLESS =
  ';((globalThis as { __zod_globalConfig?: { jitless?: boolean } }).__zod_globalConfig ??= {}).jitless = true'

async function lint(code: string) {
  const [result] = await eslint.lintText(code, { filePath: file })
  return result?.messages ?? []
}

async function located(code: string) {
  return (await lint(code))
    .filter((m) => m.ruleId === rule)
    .map((m) => ({ ruleId: m.ruleId, line: m.line, column: m.column, message: m.message }))
}

/** 1-based line and column of `needle` in `code`. */
function at(code: string, needle: string, offset = 0) {
  const index = code.indexOf(needle) + offset
  const before = code.slice(0, index).split('\n')
  return { line: before.length, column: before.at(-1)!.length + 1 }
}

describe('AC-12182025-1: the router keeps the documented Zod jitless setup', () => {
  it('the shipped router carries the documented line (the fixtures below edit it)', () => {
    expect(shipped).toContain(JITLESS)
  })

  it('reports a router with the jitless line removed, at getRouter, and points to the fix', async () => {
    const removed = shipped.replace(JITLESS, '')
    const found = await located(removed)
    expect(found.map(({ message: _, ...where }) => where)).toEqual([
      { ruleId: rule, ...at(removed, 'getRouter()') },
    ])
    expect(found[0]?.message).toMatch(/__zod_globalConfig\.jitless = true.*gotcha 19.*Not `z\.config\(\)`/)
  })

  it('reports jitless set to false, at the value', async () => {
    const off = shipped.replace(JITLESS, JITLESS.replace(/= true$/, '= false'))
    const found = await located(off)
    expect(found.map(({ message: _, ...where }) => where)).toEqual([
      { ruleId: rule, ...at(off, '.jitless = false', '.jitless = '.length) },
    ])
    expect(found[0]?.message).toMatch(/must be `true`.*gotcha 19/)
  })
})

describe('AC-12182025-2: the documented setup passes under the same rule', () => {
  it('passes the shipped router, which sets the global config without importing Zod', async () => {
    expect(shipped).not.toMatch(/from 'zod'/)
    const messages = await lint(shipped)
    expect(messages.filter((m) => m.ruleId === rule)).toEqual([])
    // The same rule is on for this file: the broken copy above is linted by this config too.
    expect(await located(shipped.replace(JITLESS, ''))).toHaveLength(1)
  })
})
