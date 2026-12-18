import { readFileSync } from 'node:fs'

import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// The stack skill's Typed params rule: a dynamic route whose loader throws notFound() gives the route
// a designed notFoundComponent. Proved through the real config on the shipped detail route, on a
// static route, and on the detail route with notFoundComponent removed (a rule that never fires, or
// fires on the shipped route, fails here).
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const detail = 'src/routes/notes_.$noteId.tsx'
const home = 'src/routes/index.tsx'
const rule = 'local/not-found-needs-component'

const route = (options: string) =>
  `import { createFileRoute, notFound } from '@tanstack/react-router'\n\nexport const Route = createFileRoute('/notes_/$noteId')({\n  loader: async ({ params }) => {\n    if (params.noteId === 'gone') throw notFound()\n  },\n${options}})\n`

async function located(code: string, filePath = detail) {
  const [result] = await eslint.lintText(code, { filePath })
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === rule)
    .map((m) => ({ ruleId: m.ruleId, line: m.line, column: m.column, message: m.message }))
}

async function severity(filePath: string) {
  const config = (await eslint.calculateConfigForFile(filePath)) as { rules?: Record<string, unknown> }
  return config.rules?.[rule]
}

describe('the not-found rule is enabled for every route file it checks', () => {
  it('uses the same error-level rule on the detail route and the static route', async () => {
    expect(await severity(detail)).toEqual([2])
    expect(await severity(home)).toEqual([2])
  })
})

describe('AC-12182022-1: WHEN a dynamic page loader throws notFound() without a notFoundComponent THEN a diagnostic names the fix', () => {
  it('reports the throw, and points to notFoundComponent', async () => {
    const found = await located(route(''))
    expect(found).toEqual([{ ruleId: rule, line: 5, column: 35, message: expect.any(String) as string }])
    expect(found[0]?.message).toMatch(/notFoundComponent/)
  })

  it('reports the shipped detail route once its notFoundComponent is removed', async () => {
    const shipped = readFileSync(detail, 'utf8')
    const broken = shipped.replace(/^\s*notFoundComponent: NoteNotFound,\n/m, '')
    expect(broken).not.toEqual(shipped)
    const found = await located(broken)
    expect(found).toHaveLength(1)
    expect(broken.split('\n')[(found[0]?.line ?? 0) - 1]).toMatch(/throw notFound\(\)/)
  })

  it('passes the same route once it has a notFoundComponent', async () => {
    expect(await located(route('  notFoundComponent: () => null,\n'))).toEqual([])
  })
})

describe('AC-12182022-2: WHEN the config lints the shipped notes detail route and a static route THEN the rule reports nothing', () => {
  it('passes the notes detail route as it ships', async () => {
    expect(await located(readFileSync(detail, 'utf8'))).toEqual([])
  })

  it('passes the static home route as it ships', async () => {
    expect(await located(readFileSync(home, 'utf8'), home)).toEqual([])
  })

  it('ignores a notFound that is not the router one, and a static route', async () => {
    const local = route('').replace(
      "import { createFileRoute, notFound } from '@tanstack/react-router'",
      "import { createFileRoute } from '@tanstack/react-router'\n\nconst notFound = () => new Error('x')",
    )
    expect(await located(local)).toEqual([])
    const fixedPath = route('').replace("'/notes_/$noteId'", "'/about'")
    expect(await located(fixedPath, home)).toEqual([])
  })
})
