import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { ESLint, type Linter } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// Replays the two snippets in examples/worker-binding.md through the installed pack config, so the
// worked example for local/worker-env-in-handler cannot drift from the rule it explains.
const RULE = 'local/worker-env-in-handler'
const FILE = 'src/server/notes-worker.ts'
const READ = 'const db = createDb(env.DB)'
const EXAMPLE = join(import.meta.dirname, 'examples', 'worker-binding.md')
const CODE_RULES = '.agents/skills/stack-tanstack-start/references/code-rules.md'

const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const markdown = readFileSync(EXAMPLE, 'utf8')

function snippet(tag: 'working' | 'violating') {
  const match = new RegExp(String.raw`\`\`\`ts ${tag}\n([\s\S]*?)\`\`\``).exec(markdown)
  if (!match?.[1]) throw new Error(`examples/worker-binding.md has no \`\`\`ts ${tag} block`)
  return match[1]
}

async function hits(code: string) {
  const [result] = await eslint.lintText(code, { filePath: FILE })
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === RULE)
    .map((m) => ({ line: m.line, column: m.column, text: code.split('\n')[m.line - 1] }))
}

/** The snippet's lines with the binding read and blank lines left out. */
const rest = (code: string) => code.split('\n').filter((l) => l.trim() && l.trim() !== READ)

/** Looks upward from the pack for the stack skill's code rules reference. */
function codeRulesReference() {
  for (let dir = process.cwd(); ; dir = dirname(dir)) {
    const file = join(dir, CODE_RULES)
    if (existsSync(file)) return file
    if (dirname(dir) === dir) throw new Error(`no ${CODE_RULES} above ${process.cwd()}`)
  }
}

describe('example: a Worker handler reads its binding per request', () => {
  it('the rule is on as an error at the named handler path', async () => {
    const config = (await eslint.calculateConfigForFile(resolve(FILE))) as Linter.Config
    expect(config.rules?.[RULE]).toEqual([2])
  })

  it('the working snippet reads env.DB inside fetch() and passes the rule', async () => {
    const code = snippet('working')
    expect(code.split('\n')).toContain(`    ${READ}`)
    expect(await hits(code)).toEqual([])
  })

  it('the violating snippet only moves the same read to module scope, and the rule reports that line', async () => {
    const working = snippet('working')
    const violating = snippet('violating')
    const lines = violating.split('\n')
    const readAt = lines.indexOf(READ)
    // The read appears once in each snippet; every other line is the same, in the same order.
    expect(readAt).toBeGreaterThan(-1)
    expect(lines.filter((l) => l.trim() === READ)).toHaveLength(1)
    expect(rest(violating)).toEqual(rest(working))

    expect(await hits(violating)).toEqual([{ line: readAt + 1, column: 21, text: READ }])
  })

  it('the example names the line and column the rule reports', async () => {
    const [hit] = await hits(snippet('violating'))
    expect(markdown).toContain(`line ${hit?.line}, column ${hit?.column} of the snippet`)
  })

  it('the example is smaller than the full code rules reference', () => {
    expect(Buffer.byteLength(markdown)).toBeLessThan(readFileSync(codeRulesReference()).byteLength)
  })
})
