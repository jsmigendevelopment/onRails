import { readFileSync } from 'node:fs'

import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// The stack skill's Typed params rule, proved through the real config: a dynamic page with a named
// segment and no params.parse is reported where it goes wrong, and the shipped detail page, a static
// page and a server route with the same kind of segment are not (a blanket match fails here).
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const detail = 'src/routes/notes_.$noteId.tsx'
const rule = 'local/params-need-parse'

const page = (params: string) =>
  `import { createFileRoute } from '@tanstack/react-router'\n\nimport { NoteView } from '@/modules/notes/ui/views/note-view'\n\nexport const Route = createFileRoute('/notes_/$noteId')({\n${params}  component: NoteView,\n})\n`

async function located(code: string, filePath = detail) {
  const [result] = await eslint.lintText(code, { filePath })
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === rule)
    .map((m) => ({ ruleId: m.ruleId, line: m.line, column: m.column, message: m.message }))
}

describe('AC-12182021-1: a dynamic page with a named $noteId segment but no params.parse is reported', () => {
  it('reports a page with no params at all, at its options', async () => {
    const [problem, ...rest] = await located(page(''))
    expect(rest).toEqual([])
    expect(problem).toMatchObject({ ruleId: rule, line: 5, column: 57 })
    expect(problem?.message).toMatch(/\$noteId/)
    expect(problem?.message).toMatch(/params: \{ parse/)
  })

  it('reports params that only stringify, at the params property', async () => {
    const [problem, ...rest] = await located(page('  params: { stringify: ({ noteId }) => ({ noteId }) },\n'))
    expect(rest).toEqual([])
    expect(problem).toMatchObject({ ruleId: rule, line: 6, column: 3 })
  })
})

describe('AC-12182021-2: the same config passes the shipped detail page and a static page', () => {
  it('passes the documented parse on the same page', async () => {
    expect(await located(page('  params: { parse: parseNoteParams },\n'))).toEqual([])
  })

  it('passes the pack detail page with parseNoteParams as it ships', async () => {
    expect(await located(readFileSync(detail, 'utf8'))).toEqual([])
  })

  it('passes a static page without params as it ships', async () => {
    const file = 'src/routes/notes.tsx'
    expect(await located(readFileSync(file, 'utf8'), file)).toEqual([])
  })

  it('leaves a server route with a $id segment alone: it is not a page', async () => {
    const file = 'src/routes/api/v1/notes_.$id.ts'
    expect(await located(readFileSync(file, 'utf8'), file)).toEqual([])
  })

  it('runs the rule on both files: it is on for every route file', async () => {
    for (const file of [detail, 'src/routes/notes.tsx']) {
      const config = (await eslint.calculateConfigForFile(file)) as { rules: Record<string, unknown> }
      expect(config.rules[rule]).toEqual([2])
    }
  })
})
