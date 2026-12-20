import { existsSync, readFileSync, statSync } from 'node:fs'

import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// The worked example for local/not-found-needs-component (#3294, slice 3). It replays the example's
// own two snippets through the installed pack config at the path the example names. The "works"
// snippet must pass, the "breaks" snippet must fail on its throw line, and the two may differ only
// in the notFoundComponent line.
const example = 'scripts/lint/examples/page-missing.md'
const reference = '../../.agents/skills/stack-tanstack-start/references/code-rules.md'
const rule = 'local/not-found-needs-component'
const detail = 'src/routes/notes_.$noteId.tsx'
const home = 'src/routes/index.tsx'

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
  it('names a rule that is on at error for the named route file', async () => {
    expect(text).toContain(`\`${rule}\``)
    expect(text).toContain(`\`${detail}\``)
    const config = (await eslint.calculateConfigForFile(detail)) as { rules?: Record<string, unknown> }
    expect(config.rules?.[rule]).toEqual([2])
  })

  it('points only at files that exist, and the replay command runs this test', () => {
    for (const file of [
      'eslint.config.js',
      'eslint-rules.not-found.js',
      detail,
      home,
      'scripts/lint/not-found-component.test.ts',
    ])
      expect([file, text.includes(`\`${file}\``), existsSync(file)]).toEqual([file, true, true])
    expect(text).toContain('pnpm exec vitest run scripts/lint/lean-page-missing.test.ts')
  })

  it('is smaller than the full code rules reference', () => {
    expect(Buffer.byteLength(text)).toBeLessThan(statSync(reference).size)
  })
})

describe('the two snippets replay against the installed config', () => {
  const works = snippet('works')
  const breaks = snippet('breaks')

  it('keeps the missing-record branch in both and varies only the component line', () => {
    for (const code of [works, breaks]) expect(code).toMatch(/throw notFound\(\)/)
    const removed = works.split('\n').filter((line) => !breaks.split('\n').includes(line))
    expect(removed).toEqual(['  notFoundComponent: NoteNotFound,'])
    expect(works.replace('  notFoundComponent: NoteNotFound,\n', '')).toEqual(breaks)
  })

  it('passes the working snippet', async () => {
    expect(await reports(works)).toEqual([])
  })

  it('reports the breaking snippet once, on the throw line the example names, pointing at the fix', async () => {
    const found = await reports(breaks)
    expect(found).toHaveLength(1)
    expect(found[0]?.line).toBe(7)
    expect(text).toContain('(line 7)')
    expect(breaks.split('\n')[6]).toMatch(/throw notFound\(\)/)
    expect(found[0]?.message).toMatch(/notFoundComponent/)
  })

  it('leaves the same breaking snippet clear on a static path', async () => {
    const fixed = breaks.replace("'/notes_/$noteId'", "'/'")
    expect(await reports(fixed, home)).toEqual([])
  })
})

describe('the existing evidence the example cites still holds', () => {
  it('passes the shipped detail route, and reports it once notFoundComponent is removed', async () => {
    const shipped = readFileSync(detail, 'utf8')
    expect(await reports(shipped)).toEqual([])
    const broken = shipped.replace(/^\s*notFoundComponent: NoteNotFound,\n/m, '')
    expect(broken).not.toEqual(shipped)
    expect(await reports(broken)).toHaveLength(1)
  })
})
