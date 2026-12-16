import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { expect, it } from 'vitest'

const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })
const view = 'src/modules/notes/ui/views/probe-view.tsx'

async function violations(code: string, filePath = view) {
  const [result] = await eslint.lintText(code, { filePath })
  expect(result?.fatalErrorCount).toBe(0)
  return result?.messages.filter((message) => message.ruleId === 'local/view-query')
}

it.each([
  "fetch('/api/v1/notes')",
  "window.fetch('/api/v1/notes')",
  'client.query(opts)',
  'client.infiniteQuery(opts)',
  'client.ensureQueryData(opts)',
  'client.prefetchInfiniteQuery(opts)',
  'usePrefetchQuery(opts)',
  'usePrefetchInfiniteQuery(opts)',
  "import { listNotes as load } from '@/modules/notes/server/notes.functions'; load()",
  'useQuery({ queryFn: load, select: row => row.title })',
  'useQuery(opts)',
  'useSuspenseQuery(opts)',
  'useInfiniteQuery(opts)',
  'useSuspenseInfiniteQuery(opts)',
  'useQueries({ queries: [opts] })',
  'useSuspenseQueries({ queries: [{...opts, select: row => row.title}, opts] })',
  "import { useQuery as read } from '@tanstack/react-query'; read(opts)",
  "import * as Q from '@tanstack/react-query'; Q.useQuery(opts)",
  'useQuery({ ...opts, select: row => row })',
  'useQuery({ ...opts, select: row => { return row } })',
  'useQuery({ ...opts, select: undefined })',
  'const select = row => row; useQuery({ ...opts, select })',
])('AC-2324-3: rejects a fetch or unselected subscription in a view — %s', async (code) => {
  expect(await violations(code)).toHaveLength(1)
})

it.each([
  'useQuery({ ...opts, select: row => row.title })',
  'useQueries({ queries: [{ ...opts, select: row => row.title }] })',
  'useSuspenseInfiniteQuery({ ...opts, select: data => data.pages.flatMap(page => page.items) })',
  'const select = row => row.title; useQuery({ ...opts, select })',
  'useNotesList(filter)',
  'useQueryClient()',
  'useMutation({ mutationFn: save })',
])('AC-2324-3: permits a narrow subscription or write — %s', async (code) => {
  expect(await violations(code)).toEqual([])
})

it('AC-2324-3: permits route loaders to start reads', async () => {
  expect(await violations('client.query(opts)', 'src/routes/probe.tsx')).toEqual([])
})
