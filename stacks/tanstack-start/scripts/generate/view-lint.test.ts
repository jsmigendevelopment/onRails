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
  'useQuery({ ...opts, refetchOnMount: "always", select: row => row.title })',
  'useQuery({ ...opts, refetchOnWindowFocus: true, select: row => row.title })',
  'useQuery({ ...opts, refetchOnReconnect: "always", select: row => row.title })',
  'useQuery({ ...opts, retryOnMount: true, select: row => row.title })',
  'useQuery({ ...opts, refetchInterval: 1000, select: row => row.title })',
  'const polling = { refetchInterval: 1000 }; useQuery({ ...opts, ...polling, select: row => row.title })',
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
  'useQuery({ ...opts, select: row => ({ ...row }) })',
  'useQuery({ ...opts, select: rows => [...rows] })',
  'useQuery({ ...opts, select: undefined })',
  'const select = row => row; useQuery({ ...opts, select })',
])('AC-2324-3: rejects a fetch or unselected subscription in a view — %s', async (code) => {
  expect(await violations(code)).toHaveLength(1)
})

it.each([
  {
    messageId: 'select',
    code: `import { queryOptions } from '@tanstack/react-query'
      const narrow = { select: row => row.title }
      const overrides = queryOptions({ queryKey: ['notes'], select: row => ({ ...row }) })
      useQuery({ ...narrow, ...overrides })`,
  },
  {
    messageId: 'select',
    code: `import { queryOptions } from '@tanstack/react-query'
      const overrides = queryOptions({
        queryKey: ['notes'],
        get select() { return (row: { title: string }) => row },
      })
      useQuery({ ...overrides })`,
  },
  {
    messageId: 'select',
    code: `import { queryOptions } from '@tanstack/react-query'
      const overrides = queryOptions({
        queryKey: ['notes'],
        select: (row: { title: string }) => ({ title: row.title }),
      })
      overrides.select = row => row
      useQuery({ ...overrides })`,
  },
  {
    messageId: 'fetch',
    code: `import { queryOptions as options } from '@tanstack/react-query'
      const overrides = options({ queryKey: ['notes'], refetchOnMount: 'always' })
      useQuery({ ...opts, ...overrides, select: row => row.title })`,
  },
  {
    messageId: 'select',
    code: 'const narrow = { select: row => row.title }; useQuery({ ...narrow, ...getOverrides() })',
  },
  {
    messageId: 'fetch',
    code: `import * as Q from '@tanstack/react-query'
      Q.useQuery({ ...Q.queryOptions({ queryFn: load }), select: row => row.title })`,
  },
])(
  'AC-2324-3: reports $messageId when a later spread can override view options',
  async ({ code, messageId }) => {
    expect(await violations(code)).toEqual([expect.objectContaining({ messageId })])
  },
)

it.each([
  'useQuery({ ...opts, select: row => row.title })',
  'useQuery({ ...getOverrides(), select: row => row.title })',
  `import { queryOptions } from '@tanstack/react-query'
    useQuery({ ...opts, select: row => row.title, ...queryOptions({ queryKey: ['notes'] }) })`,
  `import * as Q from '@tanstack/react-query'
    const overrides = Q.queryOptions({ refetchOnMount: 'always', select: row => row })
    Q.useQuery({ ...overrides, refetchOnMount: false, select: row => row.title })`,
  `import { queryOptions } from '@tanstack/react-query'
    const overrides = queryOptions({ queryKey: ['notes'], select: row => row.title })
    overrides.select = row => row
    useQuery({ ...overrides, select: row => row.title })`,
  'useQuery({ ...opts, refetchOnMount: false, refetchInterval: 0, select: row => row.title })',
  'const polling = { refetchInterval: 1000 }; useQuery({ ...opts, ...polling, refetchInterval: false, select: row => row.title })',
  'useQuery({ ...opts, select: row => ({ ...row.summary, title: row.title }) })',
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
