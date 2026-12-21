import { existsSync, readFileSync, statSync } from 'node:fs'

import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// The worked example for local/params-need-parse (#3294, slice 1). It replays the example's own
// snippets through the installed pack config at the paths the example names. The "works" snippet
// must pass, the "breaks" snippet must fail on its params line, the two may differ only in the
// parse line, and the static control must stay clear.
const example = 'scripts/lint/examples/page-params.md'
const reference = '../../.agents/skills/stack-tanstack-start/references/code-rules.md'
const rule = 'local/params-need-parse'
const detail = 'src/routes/notes_.$noteId.tsx'
const list = 'src/routes/notes.tsx'

const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const text = readFileSync(example, 'utf8')

/** The body of the one fenced block whose info string is `tsx <label>`. */
function snippet(label: string) {
  const blocks = [...text.matchAll(new RegExp('^```tsx ' + label + '\\n([\\s\\S]*?)^```$', 'gm'))]
  expect(blocks).toHaveLength(1)
  return blocks[0]?.[1] ?? ''
}

async function reports(code: string, filePath = detail) {
  const [result] = await eslint.lintText(code, { filePath })
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === rule)
    .map((m) => ({ line: m.line, message: m.message }))
}

describe('the example cites the real rule, path and evidence', () => {
  it('names a rule that is on at error for both named route files', async () => {
    expect(text).toContain(`\`${rule}\``)
    for (const file of [detail, list]) {
      expect(text).toContain(`\`${file}\``)
      const config = (await eslint.calculateConfigForFile(file)) as { rules?: Record<string, unknown> }
      expect(config.rules?.[rule]).toEqual([2])
    }
  })

  it('points only at files that exist, and the replay command runs this test', () => {
    for (const file of [
      'eslint.config.js',
      'eslint-rules.params-parse.js',
      detail,
      list,
      'scripts/lint/params-need-parse.test.ts',
    ])
      expect([file, text.includes(`\`${file}\``), existsSync(file)]).toEqual([file, true, true])
    expect(text).toContain('pnpm exec vitest run scripts/lint/lean-page-params.test.ts')
  })

  it('is smaller than the full code rules reference', () => {
    expect(Buffer.byteLength(text)).toBeLessThan(statSync(reference).size)
  })
})

describe('AC-3294-1: the snippets replay at the named paths and only the violating one triggers the rule', () => {
  const works = snippet('works')
  const breaks = snippet('breaks')

  it('keeps stringify in both and varies only the parse line', () => {
    for (const code of [works, breaks]) expect(code).toContain('stringify: ({ noteId }) => ({ noteId }),')
    const removed = works.split('\n').filter((line) => !breaks.split('\n').includes(line))
    expect(removed).toEqual(['    parse: parseNoteParams,'])
    expect(works.replace('    parse: parseNoteParams,\n', '')).toEqual(breaks)
  })

  it('passes the working snippet', async () => {
    expect(await reports(works)).toEqual([])
  })

  it('reports the stringify-only snippet once, on the params line the example names, pointing at the fix', async () => {
    const found = await reports(breaks)
    expect(found).toHaveLength(1)
    expect(found[0]?.line).toBe(7)
    expect(text).toContain('(line 7)')
    expect(breaks.split('\n')[6]).toMatch(/^\s*params: \{$/)
    expect(found[0]?.message).toMatch(/\$noteId/)
    expect(found[0]?.message).toMatch(/params: \{ parse: parseNoteParams \}/)
  })

  it('leaves the static control clear at its own path', async () => {
    expect(await reports(snippet('static'), list)).toEqual([])
  })
})

describe('the existing evidence the example cites still holds', () => {
  it('passes the shipped detail route, and reports it once parse is removed', async () => {
    const shipped = readFileSync(detail, 'utf8')
    expect(await reports(shipped)).toEqual([])
    const broken = shipped.replace(/^\s*parse: parseNoteParams,\n/m, '')
    expect(broken).not.toEqual(shipped)
    expect(broken).toContain('stringify: ({ noteId }) => ({ noteId }),')
    expect(await reports(broken)).toHaveLength(1)
  })

  it('passes the shipped static page', async () => {
    expect(await reports(readFileSync(list, 'utf8'), list)).toEqual([])
  })
})
