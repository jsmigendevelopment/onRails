import { readFileSync } from 'node:fs'

import { ESLint, type Linter } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// Replays the snippets in examples/notes-options.md through the pack's real eslint.config.js, so
// the worked example can't drift from the rule it explains. Probes are text, so the type-aware
// rules are off, as in lint-rules.test.ts.
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const RULE = 'local/query-options-only'
const queriesFile = 'src/modules/notes/hooks/notes-queries.ts'
const hooksFile = 'src/modules/notes/hooks/use-notes.ts'
const MESSAGE =
  '`useQuery` is a component hook, and route loaders import this file: keep keys and queryOptions here and call useQuery from use-<module>.ts.'

const example = readFileSync('scripts/lint/examples/notes-options.md', 'utf8')
const snippets = (heading: string) => {
  const section = new RegExp(`## ${heading}\\n([^]*?)(?=\\n## |$)`).exec(example)?.[1] ?? ''
  const found = [...section.matchAll(/```ts\n([^]*?)```/g)].map((m) => m[1] ?? '')
  if (!found.length) throw new Error(`no ts snippet under "## ${heading}"`)
  return found
}
const [factory = '', hook = ''] = snippets('Passes')
const [moved = ''] = snippets('Reported')
const HOOK_LINE = 'export const useNote = (id: string) => useQuery(notesQueries.detail(id))'

async function ruleAt(filePath: string) {
  const config = (await eslint.calculateConfigForFile(filePath)) as Linter.Config
  return config.rules?.[RULE]
}

async function hits(code: string, filePath: string) {
  const [result] = await eslint.lintText(code, { filePath })
  return (result?.messages ?? []).filter((m) => m.ruleId === RULE).map((m) => m.message)
}

describe('lean example: Notes query options and the hooks that read them', () => {
  it('the rule is on, as an error, for notes-queries.ts and off for use-notes.ts', async () => {
    expect(snippets('Passes')).toHaveLength(2)
    expect(await ruleAt(queriesFile)).toEqual([2])
    expect(await ruleAt(hooksFile)).toBeUndefined()
  })

  it('the options factory is clean in notes-queries.ts', async () => {
    expect(await hits(factory, queriesFile)).toEqual([])
  })

  it('the hook is clean in use-notes.ts', async () => {
    expect(hook).toContain(HOOK_LINE)
    expect(await hits(hook, hooksFile)).toEqual([])
  })

  it('moving the same hook call into notes-queries.ts is reported with the example message', async () => {
    expect(await hits(moved, queriesFile)).toEqual([MESSAGE])
    expect(example).toContain(`\`\`${RULE}: ${MESSAGE}\`\``)
  })

  it('the path decides it: the same code is clean in use-notes.ts, and the hook alone is reported in notes-queries.ts', async () => {
    expect(await hits(moved, hooksFile)).toEqual([])
    expect(await hits(hook, queriesFile)).toEqual([MESSAGE])
  })

  it('the violation is the factory plus the moved hook line and its import', () => {
    const before = factory.split('\n')
    const after = moved.split('\n')
    const added = after.filter((line) => !before.includes(line))
    expect(added).toEqual(["import { queryOptions, useQuery } from '@tanstack/react-query'", HOOK_LINE])
    expect(before.filter((line) => !after.includes(line))).toEqual([
      "import { queryOptions } from '@tanstack/react-query'",
    ])
  })

  it('the shipped notes-queries.ts is the passing shape', async () => {
    expect(await hits(readFileSync(queriesFile, 'utf8'), queriesFile)).toEqual([])
  })

  it('the stated gaps hold: a module hook, or another loader-imported file, is not checked', async () => {
    const moduleHook = `${factory}\nimport { useNotesList } from './use-notes'\n\nexport const useRecent = () => useNotesList({ sort: 'newest' })\n`
    expect(await hits(moduleHook, queriesFile)).toEqual([])
    expect(await hits(moved, 'src/modules/notes/hooks/notes-options.ts')).toEqual([])
  })

  it('stays smaller than the full code rules reference', () => {
    const readme = readFileSync('README.md', 'utf8')
    const start = readme.indexOf('## Code rules')
    const end = readme.indexOf('\n## ', start + 1)
    expect(start).toBeGreaterThan(-1)
    expect(Buffer.byteLength(example)).toBeLessThan(Buffer.byteLength(readme.slice(start, end)))
  })
})
