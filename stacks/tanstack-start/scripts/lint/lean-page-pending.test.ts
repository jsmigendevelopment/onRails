import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// Replays the two snippets in examples/page-pending.md through the installed config, so the worked
// example can't drift from the rule it explains. The probes are text, so type-aware rules are off.
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const RULE = 'local/ssr-needs-pending-component'
const REASON = 'local/ssr-needs-reason'
const EXAMPLE = 'scripts/lint/examples/page-pending.md'
const doc = readFileSync(EXAMPLE, 'utf8')

const snippet = (name: 'works' | 'breaks') => {
  const match = new RegExp('```tsx ' + name + '\\n([\\s\\S]*?)```').exec(doc)
  if (!match?.[1]) throw new Error(`${EXAMPLE} has no \`\`\`tsx ${name} block`)
  return match[1]
}
const replayPath = /\*\*Replayed at:\*\* `([^`]+)`/.exec(doc)?.[1] ?? ''

async function hits(code: string) {
  const [result] = await eslint.lintText(code, { filePath: replayPath })
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === RULE || m.ruleId === REASON)
    .map((m) => ({ ruleId: m.ruleId, line: m.line, column: m.column }))
}

/** The skill's full code rules reference, looked up from the kit's pack folder or an app's root. */
function codeRulesReference() {
  for (let dir = resolve('.'); ; dir = dirname(dir)) {
    const file = join(dir, '.agents/skills/stack-tanstack-start/references/code-rules.md')
    if (existsSync(file)) return file
    if (dirname(dir) === dir) return undefined
  }
}

describe('AC-3294-2: the pending-component example replays against the installed config', () => {
  it('names a route file, where the rule is on, and not a component file, where it is off', async () => {
    expect(replayPath).toMatch(/^src\/routes\/.+\.tsx$/)
    const severity = async (file: string) =>
      ((await eslint.calculateConfigForFile(file)) as { rules?: Record<string, unknown> }).rules?.[RULE]
    expect(await severity(replayPath)).toEqual([2])
    expect(await severity('src/components/notes-board.tsx')).toBeUndefined()
  })

  it('the working change is clean and the minimal edit is reported once, at `ssr:`', async () => {
    expect(await hits(snippet('works'))).toEqual([])
    expect(await hits(snippet('breaks'))).toEqual([{ ruleId: RULE, line: 5, column: 3 }])
  })

  it('holds the SSR reason fixed and removes only the pending component', () => {
    const works = snippet('works').split('\n')
    const removed = works.filter((line) => !snippet('breaks').split('\n').includes(line))
    expect(removed).toEqual(['  pendingComponent: BoardSkeleton,'])
    expect(works.filter((line) => !line.includes('pendingComponent:'))).toEqual(snippet('breaks').split('\n'))
  })

  it('cites the real rule and its existing proof', () => {
    expect(doc).toContain(`\`${RULE}\``)
    expect(readFileSync('eslint-rules.js', 'utf8')).toContain("'ssr-needs-pending-component'")
    expect(readFileSync('eslint.config.js', 'utf8')).toContain(`'${RULE}': 'error'`)
    expect(doc).toContain('AC-2633-1')
    expect(readFileSync('scripts/lint/lint-rules.test.ts', 'utf8')).toContain('AC-2633-1')
    expect(doc).toContain('pnpm vitest run scripts/lint/lean-page-pending.test.ts')
  })

  const reference = codeRulesReference()
  it.skipIf(!reference)('is smaller than the full code rules reference', () => {
    expect(statSync(EXAMPLE).size).toBeLessThan(statSync(reference ?? EXAMPLE).size)
  })
})
