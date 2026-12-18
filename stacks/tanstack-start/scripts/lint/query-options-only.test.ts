import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { describe, expect, it } from 'vitest'

// The stack skill's "Query keys and options": hooks/<module>-queries.ts holds keys and options
// only (route loaders import it), and the hooks components call live in use-<module>.ts. Proved
// through the real config, as in lint-rules.test.ts.
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const rule = 'local/query-options-only'
const queriesFile = 'src/modules/notes/hooks/notes-queries.ts'
const hooksFile = 'src/modules/notes/hooks/use-notes.ts'

async function located(code: string, filePath: string) {
  const [result] = await eslint.lintText(code, { filePath })
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === rule)
    .map((m) => ({ line: m.line, column: m.column }))
}

const probe = (imports: string, body: string) =>
  `${imports}\n\nexport const probeQueries = { all: () => queryOptions({ queryKey: ['probe'] }) }\n\n${body}\n`

describe('AC-2634-1: React Query hooks stay out of the keys-and-options file', () => {
  const imports = "import { queryOptions, useQuery } from '@tanstack/react-query'"
  const call = 'export const useProbe = () => useQuery(probeQueries.all())'

  it('reports useQuery in notes-queries.ts, at the call, and not in use-notes.ts', async () => {
    expect(await located(probe(imports, call), queriesFile)).toEqual([{ line: 5, column: 31 }])
    expect(await located(probe(imports, call), hooksFile)).toEqual([])
  })

  it.each([
    [
      'an aliased hook',
      "import { queryOptions, useSuspenseQuery as read } from '@tanstack/react-query'",
      'export const useProbe = () => read(probeQueries.all())',
    ],
    [
      'a hook through a namespace import',
      "import * as rq from '@tanstack/react-query'\nconst queryOptions = rq.queryOptions",
      'export const useProbe = () => rq.useInfiniteQuery(probeQueries.all())',
    ],
    [
      'useQueryClient',
      "import { queryOptions, useQueryClient } from '@tanstack/react-query'",
      'export const useProbe = () => useQueryClient()',
    ],
  ])('reports %s', async (_, lines, body) => {
    expect(await located(probe(lines, body), queriesFile)).toHaveLength(1)
  })

  it('allows keys, queryOptions and same-named helpers that are not React Query hooks', async () => {
    const helpers = "import { queryOptions } from '@tanstack/react-query'\nconst useQuery = (o: unknown) => o"
    expect(
      await located(probe(helpers, 'export const probe = useQuery(probeQueries.all())'), queriesFile),
    ).toEqual([])
  })
})
