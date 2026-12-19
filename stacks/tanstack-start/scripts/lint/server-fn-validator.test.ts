import { readFileSync } from 'node:fs'

import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// The stack skill's gotcha 4, proved through the real config on two form functions side by side:
// one passes a Zod schema straight to .validator(), the other the pack's typed pass-through. A rule
// that is not wired up, or that fires on both, fails here.
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const file = 'src/modules/notes/server/probe.functions.ts'
const rule = 'local/server-fn-validator-pass-through'

const paired = `import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'

type CreateNoteInput = { title: string }
const createNoteSchema = z.object({ title: z.string().min(1) })

export const createDirect = createServerFn({ method: 'POST' })
  .validator(createNoteSchema)
  .handler(({ data }) => data)

export const createPassThrough = createServerFn({ method: 'POST' })
  .validator((data: CreateNoteInput): unknown => data)
  .handler(({ data }) => data)
`

async function located(code: string, filePath = file) {
  const [result] = await eslint.lintText(code, { filePath })
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === rule)
    .map((m) => ({ ruleId: m.ruleId, line: m.line, column: m.column, message: m.message }))
}

/** 1-based line and column of `needle` in `code`. */
function at(code: string, needle: string, offset = 0) {
  const index = code.indexOf(needle) + offset
  const before = code.slice(0, index).split('\n')
  return { line: before.length, column: before.at(-1)!.length + 1 }
}

describe('AC-2590-1: only the form function that bypasses the field-error envelope is reported', () => {
  it('reports the direct schema at its argument and leaves the pass-through alone', async () => {
    const found = await located(paired)
    expect(found.map(({ message: _, ...where }) => where)).toEqual([
      { ruleId: rule, ...at(paired, '.validator(createNoteSchema)', '.validator('.length) },
    ])
    expect(found[0]?.message).toMatch(/pass-through.*gotcha 4.*no field messages/)
  })

  it('reports an inline schema and one reached through middleware', async () => {
    const code = `import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'

export const a = createServerFn({ method: 'POST' })
  .middleware([])
  .validator(z.object({ id: z.string() }))
  .handler(({ data }) => data)
`
    expect((await located(code)).map(({ message: _, ...where }) => where)).toEqual([
      { ruleId: rule, ...at(code, 'z.object({ id') },
    ])
  })

  it('leaves a .validator() outside a createServerFn() chain alone', async () => {
    const code = `import { z } from 'zod'

declare const form: { validator: (s: unknown) => unknown }
export const ok = form.validator(z.object({ id: z.string() }))
`
    expect(await located(code)).toEqual([])
  })

  it("passes the pack's shipped server functions", async () => {
    const shippedFile = 'src/modules/notes/server/notes.functions.ts'
    const shipped = readFileSync(shippedFile, 'utf8')
    expect(shipped).toContain('.validator((data: CreateNoteInput): unknown => data)')
    expect(await located(shipped, shippedFile)).toEqual([])
  })
})
