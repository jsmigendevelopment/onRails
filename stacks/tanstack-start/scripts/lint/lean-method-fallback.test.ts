import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { ESLint, type Linter } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

import { methodNotAllowed } from '../../src/lib/http'

// Replays the two snippets in examples/method-fallback.md through the installed pack config, so the
// worked example for local/api-route-any cannot drift from the rule it explains.
const RULE = 'local/api-route-any'
const API_FILE = 'src/routes/api/v1/notes.ts'
const PAGE_FILE = 'src/routes/notes.tsx'
const FALLBACK = "ANY: methodNotAllowed('GET', 'POST'),"
const EXAMPLE = join(import.meta.dirname, 'examples', 'method-fallback.md')
const CODE_RULES = '.agents/skills/stack-tanstack-start/references/code-rules.md'

const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const markdown = readFileSync(EXAMPLE, 'utf8')

function snippet(tag: 'working' | 'violating') {
  const match = new RegExp(String.raw`\`\`\`ts ${tag}\n([\s\S]*?)\`\`\``).exec(markdown)
  if (!match?.[1]) throw new Error(`examples/method-fallback.md has no \`\`\`ts ${tag} block`)
  return match[1]
}

async function hits(code: string, filePath = API_FILE) {
  const [result] = await eslint.lintText(code, { filePath })
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === RULE)
    .map((m) => ({
      rule: m.ruleId,
      line: m.line,
      column: m.column,
      at: code.split('\n')[m.line - 1]?.trim(),
    }))
}

/** Looks upward from the pack for the stack skill's code rules reference. */
function codeRulesReference() {
  for (let dir = process.cwd(); ; dir = dirname(dir)) {
    const file = join(dir, CODE_RULES)
    if (existsSync(file)) return file
    if (dirname(dir) === dir) throw new Error(`no ${CODE_RULES} above ${process.cwd()}`)
  }
}

describe('AC-3304-4: only the Notes API route without the methodNotAllowed fallback triggers the rule', () => {
  it('the rule is on as an error at the versioned API path, and off for a page route', async () => {
    const api = (await eslint.calculateConfigForFile(resolve(API_FILE))) as Linter.Config
    const page = (await eslint.calculateConfigForFile(resolve(PAGE_FILE))) as Linter.Config
    expect(api.rules?.[RULE]).toEqual([2])
    expect(page.rules?.[RULE]).toBeUndefined()
  })

  it('the working snippet keeps GET and POST, ends with the fallback and passes the rule', async () => {
    const code = snippet('working')
    expect(code).toContain("createFileRoute('/api/v1/notes')")
    expect(code).toContain('GET: ({ request })')
    expect(code).toContain(FALLBACK)
    expect(await hits(code)).toEqual([])
  })

  it('the violating snippet removes only the fallback line, and the rule names the handlers', async () => {
    const working = snippet('working').split('\n')
    const violating = snippet('violating').split('\n')
    expect(violating).toEqual(working.filter((l) => l.trim() !== FALLBACK))
    expect(violating.length).toBe(working.length - 1)

    const handlersAt = violating.findIndex((l) => l.includes('handlers: {'))
    expect(await hits(snippet('violating'))).toEqual([
      { rule: RULE, line: handlersAt + 1, column: 5, at: 'handlers: {' },
    ])
  })

  it('a page route is not an API route, so the same code passes there', async () => {
    expect(await hits(snippet('violating'), PAGE_FILE)).toEqual([])
  })

  it('the fallback answers an unsupported method with 405, Allow and the envelope', async () => {
    const response = methodNotAllowed('GET', 'POST')()
    expect(response.status).toBe(405)
    expect(response.headers.get('allow')).toBe('GET, POST')
    expect(await response.json()).toEqual({
      ok: false,
      error: { code: 'validation', message: 'Use GET or POST.' },
    })
    expect(markdown).toContain(
      '{ "ok": false, "error": { "code": "validation", "message": "Use GET or POST." } }',
    )
  })

  it('the example is smaller than the full code rules reference', () => {
    expect(Buffer.byteLength(markdown)).toBeLessThan(readFileSync(codeRulesReference()).byteLength)
  })
})
