import { readFileSync } from 'node:fs'

import { ESLint, type Linter } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// Replays the two snippets in examples/notes-selection.md through the pack's real eslint.config.js,
// so the worked example can't drift from the rule it explains. Probes are text, so the type-aware
// rules are off, as in lint-rules.test.ts.
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const RULE = 'local/view-reads'
const view = 'src/modules/notes/ui/views/note-view.tsx'
const loader = 'src/routes/notes_.$noteId.tsx'
const FORCED = 'Start the read in the route loader. Reuse its query options in the view.'

const example = readFileSync('scripts/lint/examples/notes-selection.md', 'utf8')
const snippet = (heading: string) => {
  const match = new RegExp(`## ${heading}\\n[^]*?\`\`\`tsx\\n([^]*?)\`\`\``).exec(example)
  if (!match?.[1]) throw new Error(`no tsx snippet under "## ${heading}"`)
  return match[1]
}
const passes = snippet('Passes')
const reported = snippet('Reported')

async function ruleAt(filePath: string) {
  const config = (await eslint.calculateConfigForFile(filePath)) as Linter.Config
  return config.rules?.[RULE]
}

async function hits(code: string, filePath = view) {
  const [result] = await eslint.lintText(code, { filePath })
  return (result?.messages ?? []).filter((m) => m.ruleId === RULE).map((m) => m.message)
}

describe('lean example: a Notes view subscribes to selected fields', () => {
  it('the rule is on, as an error, at the named view path and off for the loader', async () => {
    expect(await ruleAt(view)).toEqual([2])
    expect(await ruleAt(loader)).toBeUndefined()
  })

  it('the selected subscription passes', async () => {
    expect(await hits(passes)).toEqual([])
  })

  it('the forced read is reported with the example message', async () => {
    expect(await hits(reported)).toEqual([FORCED])
    expect(example).toContain(`\`${RULE}: ${FORCED}\``)
  })

  it('the violation is one added line in the view, and the loader still starts the read', () => {
    const before = passes.split('\n')
    const after = reported.split('\n')
    const added = after.filter((line) => !before.includes(line))
    expect(added).toEqual(["    refetchOnMount: 'always',"])
    expect(after.filter((line) => !added.includes(line))).toEqual(before)
    expect(readFileSync(loader, 'utf8')).toContain(
      'await context.queryClient.query(notesQueries.detail(noteId))',
    )
  })

  it('the shipped note view is the passing shape', async () => {
    expect(await hits(readFileSync(view, 'utf8'))).toEqual([])
  })

  it('the stated gap holds: the same forced read outside views is not checked', async () => {
    expect(await hits(reported, 'src/modules/notes/ui/components/note-title.tsx')).toEqual([])
    expect(await hits(reported, 'src/modules/notes/ui/sections/note-title.tsx')).toEqual([])
  })

  it('stays smaller than the full code rules reference', () => {
    const readme = readFileSync('README.md', 'utf8')
    const start = readme.indexOf('## Code rules')
    const end = readme.indexOf('\n## ', start + 1)
    expect(start).toBeGreaterThan(-1)
    expect(Buffer.byteLength(example)).toBeLessThan(Buffer.byteLength(readme.slice(start, end)))
  })
})
