import { existsSync, readFileSync, statSync } from 'node:fs'

import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// The worked example in examples/page-navigation.md, replayed as written: both snippets are read
// from the example and linted through the pack's own config at the Notes path it names, so the
// example can't drift from the rule. Type-aware rules are off: the routing selectors read syntax only.
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const EXAMPLE = 'scripts/lint/examples/page-navigation.md'
const NOTES_FILE = 'src/modules/notes/ui/components/note-item.tsx'
const RULE = 'no-restricted-syntax'
const BUILT_PATH =
  'A path built from a string: pass `to="/notes/$noteId"` with `params={{ noteId }}` instead.'
// The stack skill's full table, at the app root (an app) or the kit root (this repo).
const CODE_RULES = [
  '.agents/skills/stack-tanstack-start/references/code-rules.md',
  '../../.agents/skills/stack-tanstack-start/references/code-rules.md',
]

const example = readFileSync(EXAMPLE, 'utf8')

function snippet(name: 'working' | 'violating') {
  const block = new RegExp(`<!-- replay: ${name} -->\\s*\`\`\`tsx\\n([\\s\\S]*?)\`\`\``).exec(example)
  if (!block?.[1]) throw new Error(`${EXAMPLE} has no "replay: ${name}" tsx block`)
  return block[1]
}

async function messages(code: string, filePath = NOTES_FILE) {
  const [result] = await eslint.lintText(code, { filePath })
  return (result?.messages ?? []).map((m) => ({ ruleId: m.ruleId, line: m.line, message: m.message }))
}

describe('slice 4: the example names the real rule at the real Notes path', () => {
  it('turns no-restricted-syntax on at the Notes component with the routing selectors', async () => {
    const config = (await eslint.calculateConfigForFile(NOTES_FILE)) as { rules: Record<string, unknown[]> }
    const [severity, ...selectors] = config.rules[RULE] ?? []
    expect(severity).toBe(2)
    expect(selectors).toContainEqual(expect.objectContaining({ message: BUILT_PATH }))
    expect(example).toContain(`\`${RULE}\``)
    expect(example).toContain(NOTES_FILE)
  })

  it('cites evidence that exists: the shipped links pass and the existing negatives are there', async () => {
    for (const file of [NOTES_FILE, 'src/modules/notes/ui/sections/recent-notes-section.tsx']) {
      expect(example).toContain(file.split('/').pop())
      expect((await messages(readFileSync(file, 'utf8'), file)).filter((m) => m.ruleId === RULE)).toEqual([])
    }
    expect(readFileSync('scripts/lint/lint-rules.test.ts', 'utf8')).toContain(
      'lint: links and navigation stay type-safe',
    )
  })
})

describe('slice 4: the check tells a typed Link from a string-built destination', () => {
  it('passes the working snippet, external link included, with nothing reported at all', async () => {
    const code = snippet('working')
    expect(code).toContain('params={{ noteId: note.id }}')
    expect(code).toContain('<a href="https://example.com/help">')
    expect(await messages(code)).toEqual([])
  })

  it('reports the violating snippet once, at the built destination, and not its external link', async () => {
    const code = snippet('violating')
    const line = code.split('\n').findIndex((l) => l.includes('to={`/notes/${')) + 1
    expect(await messages(code)).toEqual([{ ruleId: RULE, line, message: BUILT_PATH }])
    expect(example).toContain(`line ${line}:`)
    expect(example).toContain(`${RULE}: ${BUILT_PATH}`)
  })

  it('is a minimal edit: only the Link element differs between the two snippets', () => {
    const rest = (code: string) => code.replace(/<Link[\s\S]*?<\/Link>/, '<Link />')
    expect(snippet('violating')).not.toEqual(snippet('working'))
    expect(rest(snippet('violating'))).toEqual(rest(snippet('working')))
  })
})

describe('slice 4: the example stays lean and replays in one command', () => {
  it('is smaller than the full code rules reference', () => {
    const reference = CODE_RULES.find((path) => existsSync(path))
    expect(reference).toBeDefined()
    expect(statSync(EXAMPLE).size).toBeLessThan(statSync(reference ?? EXAMPLE).size)
  })

  it('names this test as its one-command replay', () => {
    expect(example).toContain('pnpm exec vitest run scripts/lint/lean-page-navigation.test.ts')
  })
})
