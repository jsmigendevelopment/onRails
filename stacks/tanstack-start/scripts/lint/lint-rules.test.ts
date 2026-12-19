import { mkdirSync, rmSync, writeFileSync } from 'node:fs'

import { ESLint } from 'eslint'
import tseslint from 'typescript-eslint'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// The routing, store and SSR rules in eslint.config.js and eslint-rules.js, each proved on a
// deliberate violation through the real config (a rule that never fires passes silently). The
// probes are text, not files, so the type-aware rules are off: these rules read syntax only.
const eslint = new ESLint({ cwd: process.cwd(), overrideConfig: tseslint.configs.disableTypeChecked })

async function rulesHit(code: string, filePath: string) {
  const [result] = await eslint.lintText(code, { filePath })
  return (result?.messages ?? []).map((m) => `${m.ruleId}: ${m.message}`)
}

const SYNTAX = 'no-restricted-syntax'

describe('lint: links and navigation stay type-safe', () => {
  const file = 'src/components/lint-probe.tsx'
  const component = (body: string) =>
    `import { Link, useNavigate } from '@tanstack/react-router'\n\nexport function Probe({ id }: { id: string }) {\n  const navigate = useNavigate()\n  void navigate\n  void Link\n  void id\n  return ${body}\n}\n`

  it.each([
    ['a raw internal <a href>', '<a href="/notes">Notes</a>'],
    ['an <a href> built from a template', '<a href={`/notes/${id}`}>Note</a>'],
    ['a Link to a string-built path', '<Link to={`/notes/${id}`}>Note</Link>'],
    ['a Link to a concatenated path', "<Link to={'/notes/' + id}>Note</Link>"],
  ])('refuses %s', async (_, jsx) => {
    expect((await rulesHit(component(jsx), file)).some((m) => m.startsWith(SYNTAX))).toBe(true)
  })

  it('refuses navigate() with a string or a string-built `to`', async () => {
    for (const call of ["navigate('/notes')", 'navigate({ to: `/notes/${id}` })'])
      expect(
        (await rulesHit(component(`(void ${call}, null)`), file)).some((m) => m.startsWith(SYNTAX)),
      ).toBe(true)
  })

  it('allows typed links, external links, anchors and object navigation', async () => {
    const ok = component(
      '<>\n<Link to="/notes/$noteId" params={{ noteId: id }}>Note</Link>\n<a href="https://example.com">Out</a>\n<a href="#main">Skip</a>\n<button onClick={() => void navigate({ to: "/notes" })}>Go</button>\n</>',
    )
    expect((await rulesHit(ok, file)).filter((m) => m.startsWith(SYNTAX))).toEqual([])
  })
})

describe('lint: a Zustand store never holds server data', () => {
  it.each([
    ["import { useQuery } from '@tanstack/react-query'", 'src/stores/probe-store.ts'],
    ["import { useNotesList } from '@/modules/notes/hooks/use-notes'", 'src/stores/probe-store.ts'],
    ["import type { NoteDto } from '@/modules/notes/types'", 'src/stores/probe-store.ts'],
    ["import type { NoteDto } from '../types'", 'src/modules/notes/stores/probe-store.ts'],
    ["import { listNotes } from '../server/notes.functions'", 'src/modules/notes/stores/probe-store.ts'],
  ])('refuses %s in %s', async (line, file) => {
    const hits = await rulesHit(`${line}\n\nexport const probe = 1\n`, file)
    expect(hits.some((m) => m.startsWith('no-restricted-imports'))).toBe(true)
  })

  it('allows client-only imports in a store', async () => {
    const hits = await rulesHit(
      "import { cn } from '@/lib/utils'\n\nexport const probe = cn\n",
      'src/stores/probe-store.ts',
    )
    expect(hits.filter((m) => m.startsWith('no-restricted-imports'))).toEqual([])
  })
})

describe('lint: a route that is not fully server-rendered says why', () => {
  const route = (option: string) =>
    `import { createFileRoute } from '@tanstack/react-router'\n\nexport const Route = createFileRoute('/probe')({\n${option}\n})\n`
  const file = 'src/routes/probe.tsx'

  it('refuses ssr: false or data-only with no reason, and a redundant ssr: true', async () => {
    for (const option of ['  ssr: false,', "  ssr: 'data-only',", '  ssr: true,'])
      expect((await rulesHit(route(option), file)).some((m) => m.startsWith('local/ssr-needs-reason'))).toBe(
        true,
      )
  })

  it('accepts ssr: false with a reason above it', async () => {
    const hits = await rulesHit(route('  // ssr: the canvas editor needs window.\n  ssr: false,'), file)
    expect(hits.filter((m) => m.startsWith('local/ssr-needs-reason'))).toEqual([])
  })
})

describe('AC-2633-1: a browser-only route has a pending component', () => {
  const file = 'src/routes/probe.tsx'
  const rule = 'local/ssr-needs-pending-component'
  const route = (ssr: string, extra = '') =>
    `import { createFileRoute } from '@tanstack/react-router'\n\nexport const Route = createFileRoute('/probe')({\n  // ssr: the canvas editor reads window when it renders.\n  ssr: ${ssr},\n${extra}  component: () => null,\n})\n`
  const located = async (code: string) =>
    ((await eslint.lintText(code, { filePath: file }))[0]?.messages ?? [])
      .filter((m) => m.ruleId === rule || m.ruleId === 'local/ssr-needs-reason')
      .map((m) => ({ ruleId: m.ruleId, line: m.line, column: m.column }))

  it('reports only the documented route without a pendingComponent, at its `ssr:`', async () => {
    for (const ssr of ['false', "'data-only'"]) {
      expect(await located(route(ssr))).toEqual([{ ruleId: rule, line: 5, column: 3 }])
      expect(await located(route(ssr, '  pendingComponent: () => null,\n'))).toEqual([])
    }
  })

  it('leaves inherited and dynamic settings alone', async () => {
    for (const code of [route('() => false'), route('false', '  ...browserOnly,\n')])
      expect((await located(code)).filter((m) => m.ruleId === rule)).toEqual([])
  })
})

describe('AC-2592-1: each router gets its own query client', () => {
  const file = 'src/router.tsx'
  const rule = 'local/query-client-per-request'
  const router = (outside: string, inside: string) =>
    `import { QueryClient } from '@tanstack/react-query'\nimport { createRouter } from '@tanstack/react-router'\n\nimport { routeTree } from './routeTree.gen'\n${outside}\nexport function getRouter() {\n${inside}\n  return createRouter({ routeTree, context: { queryClient } })\n}\n`
  const located = async (code: string) =>
    ((await eslint.lintText(code, { filePath: file }))[0]?.messages ?? [])
      .filter((m) => m.ruleId === rule)
      .map((m) => ({ ruleId: m.ruleId, line: m.line, column: m.column }))

  it('reports only the router that shares one client across requests, at the `new QueryClient`', async () => {
    const shared = router('const queryClient = new QueryClient()\n', '')
    const perRequest = router('', '  const queryClient = new QueryClient()')
    expect(await located(shared)).toEqual([{ ruleId: rule, line: 5, column: 21 }])
    expect(await located(perRequest)).toEqual([])
  })
})

describe('AC-2637-1: vite.config.ts writes the extension on local imports', () => {
  const rule = 'local/vite-config-import-extensions'
  const config =
    "import { defineConfig } from 'vite'\n\nimport { helper } from './scripts/helper'\nimport { site } from './src/lib/site.ts'\n\nexport default defineConfig({ define: { helper, site } })\n"

  it('reports only the extensionless helper, at its specifier, and leaves packages alone', async () => {
    const [result] = await eslint.lintText(config, { filePath: 'vite.config.ts' })
    const hits = (result?.messages ?? [])
      .filter((m) => m.ruleId === rule)
      .map((m) => ({ ruleId: m.ruleId, line: m.line, column: m.column, message: m.message }))
    expect(hits).toEqual([
      {
        ruleId: rule,
        line: 3,
        column: 24,
        message:
          "Vite 8's native config loader needs the extension: import './scripts/helper.ts' (stack skill, gotcha 25).",
      },
    ])
  })
})

// "Compose, don't couple" (#92): a controller composes services, a service composes
// repositories. The boundary check needs imports that resolve, so each probe sits in the real
// notes server folder and imports a file that exists there.
describe('lint: services and repositories do not import their own kind', () => {
  const dir = 'src/modules/notes/server'
  const boundaryHits = async (code: string, file: string) =>
    (await rulesHit(code, `${dir}/${file}`)).filter((m) => m.startsWith('boundaries/dependencies'))

  const port = "import type { NotesRepository } from './notes.repository'\n"
  const service = "import type { NotesService } from './notes.service'\n"

  it('AC-707-1: refuses a service importing another service, and says a controller composes them', async () => {
    const hits = await boundaryHits(service, 'tags.service.ts')
    expect(hits).toHaveLength(1)
    expect(hits[0]).toContain('a controller composes services')
  })

  it.each([
    ['a port into a port of another name', port, 'tags.repository.ts'],
    [
      'an adapter into a port of another name',
      "import { drizzleNotesRepository } from './notes.repository.drizzle'\n",
      'tags.repository.ts',
    ],
    [
      'a memory fake into a Drizzle adapter',
      "import { drizzleNotesRepository } from './notes.repository.drizzle'\n",
      'notes.repository.memory.ts',
    ],
    ['a Drizzle adapter into a port of another name', port, 'tags.repository.drizzle.ts'],
    ['a memory fake into a port of another name', port, 'tags.repository.memory.ts'],
    [
      'a port into its own memory fake',
      "import { memoryNotesRepository } from './notes.repository.memory'\n",
      'notes.repository.ts',
    ],
  ])('AC-707-2: refuses a repository importing a repository: %s', async (_, code, file) => {
    const hits = await boundaryHits(code, file)
    expect(hits).toHaveLength(1)
    expect(hits[0]).toContain('a service composes repositories')
  })

  it.each([
    ['a Drizzle adapter imports its own port', port, 'notes.repository.drizzle.ts'],
    ['a memory fake imports its own port', port, 'notes.repository.memory.ts'],
    ['a service imports a repository port', port, 'tags.service.ts'],
    ['a controller imports a service', service, 'tags.controller.ts'],
    ['a service test imports its service', service, 'tags.service.test.ts'],
  ])('AC-707-3: allows it when %s', async (_, code, file) => {
    expect(await boundaryHits(code, file)).toEqual([])
  })
})

// An adapter may import its own port, in its own module only. A second module needs a real
// `*.repository.ts` for the import to resolve, so the test writes one and removes it after.
describe('lint: an adapter reaches its own port, never the same-named port of another module', () => {
  const other = 'src/modules/lint-probe-other/server'

  beforeAll(() => {
    mkdirSync(other, { recursive: true })
    writeFileSync(`${other}/notes.repository.ts`, 'export type OtherNotesRepository = never\n')
  })
  afterAll(() => rmSync('src/modules/lint-probe-other', { recursive: true, force: true }))

  it.each(['notes.repository.drizzle.ts', 'notes.repository.memory.ts'])(
    'AC-707-5: refuses %s importing a port of the same name in another module',
    async (file) => {
      const code =
        "import type { OtherNotesRepository } from '@/modules/lint-probe-other/server/notes.repository'\n"
      const hits = (await rulesHit(code, `src/modules/notes/server/${file}`)).filter((m) =>
        m.startsWith('boundaries/dependencies'),
      )
      expect(hits).toHaveLength(1)
    },
  )
})

describe('AC-2324-3: loaders start reads and views subscribe to selected data', () => {
  const view = 'src/modules/notes/ui/views/probe-view.tsx'
  const hits = async (code: string, file = view) =>
    (await rulesHit(code, file)).filter((message) => message.startsWith('local/view-reads:'))

  const disabledQuery = 'useQuery({ ...notesQueries.detail(id), enabled: false, select: note => note.title })'
  const group =
    'useQueries({ queries: [{ ...notesQueries.detail(id), enabled: false, select: (note: NoteDto) => note.title }] })'
  const paged = 'useInfiniteQuery({ ...options, select: data => data.pages.map(page => page.title) })'
  it.each([
    "useQuery({ ...notesQueries.detail(id), select: note => note.title, refetchOnMount: 'always' })",
    "const mode = 'always' as const; useInfiniteQuery({ ...opts, select: titles, refetchOnMount: mode })",
    "useQueries({ queries: [{ ...opts, select: title, refetchOnMount: () => 'always' }] })",
    "useSuspenseQuery({ ...opts, select: title, refetchOnMount: refresh ? 'always' : false })",
    "function mode() { return 'always' }; useQuery({ ...opts, select: title, refetchOnMount: mode })",
  ])('reports a forced read on mount: %s', async (code) => {
    expect(await hits(code)).toEqual([expect.stringContaining('Start the read in the route loader')])
  })

  it.each([
    "useQuery({ ...notesQueries.detail(id), select: note => note.title, refetchOnWindowFocus: 'always' })",
    "const focus = { refetchOnWindowFocus: () => 'always' }; useQueries({ queries: [{ ...opts, ...focus, select: title }] })",
  ])('reports a forced read on window focus: %s', async (code) => {
    expect(await hits(code)).toEqual([expect.stringContaining('Start the read in the route loader')])
  })

  it.each([
    'useQuery({ ...notesQueries.detail(id), select: n => n.title, refetchInterval: 1000 })',
    'useQuery({ ...notesQueries.detail(id), select: n => n.title, refetchInterval: 30 * 1000 })',
    'useQuery({ ...opts, select: title, refetchInterval: () => 30 * 1000 })',
    'const seconds = 30; useQuery({ ...opts, select: title, refetchInterval: (seconds + 1) * 1000 })',
    'const unit = 1000; useQuery({ ...opts, select: title, refetchInterval: unit + unit })',
    'const ms = 2000; useInfiniteQuery({ ...opts, select: titles, refetchInterval: ms })',
    'useQueries({ queries: [{ ...opts, select: title, refetchInterval: () => live ? 500 : false }] })',
    "useQuery({ ...opts, staleTime: 'static', select: title, refetchInterval: 3000 })",
    'const polling = { refetchInterval: 1000 }; useQuery({ ...notesQueries.detail(id), select: n => n.title, ...polling })',
    'const poll = { refetchInterval: 500 } as const; const options = { ...poll, select: title }; useQuery(options)',
    'const poll = { refetchInterval: 500 }; useQuery({ select: title, refetchInterval: false, ...poll })',
    'const poll = { refetchInterval: () => 500 }; useQueries({ queries: [{ ...opts, ...poll, select: title }] })',
    "const ms = 'refetchInterval'; const poll = { [ms]: 1000 }; useQuery({ ...opts, select: title, ...poll })",
  ])('reports polling started by the view: %s', async (code) => {
    expect(await hits(code)).toEqual([expect.stringContaining('Start the read in the route loader')])
  })

  it.each([
    'useQuery({ ...notesQueries.detail(id), select: note => note.title })',
    'useQuery({ ...opts, select: title, refetchInterval: false })',
    'useQuery({ ...opts, select: title, refetchInterval: 0 })',
    'useQuery({ ...opts, select: title, refetchInterval: 0 * 1000 })',
    'useQuery({ ...opts, select: title, refetchInterval: () => 500 - 500 })',
    'useQuery({ ...opts, select: title, refetchInterval: 1000 / 0 })',
    'useQuery({ ...opts, select: title, refetchInterval: () => false })',
    'useQuery({ ...opts, enabled: false, select: title, refetchInterval: 1000 })',
    'useQuery({ ...opts, select: title, refetchOnMount: false })',
    'useQuery({ ...opts, select: title, refetchOnMount: true })',
    "useQuery({ ...opts, enabled: false, select: title, refetchOnMount: 'always' })",
    "useQuery({ ...opts, staleTime: 'static', select: title, refetchOnMount: 'always' })",
    'useQuery({ ...opts, select: title, refetchOnWindowFocus: true })',
    'useQuery({ ...opts, select: title, refetchOnWindowFocus: false })',
    "useQuery({ ...opts, enabled: false, select: title, refetchOnWindowFocus: 'always' })",
    "useQuery({ ...opts, staleTime: 'static', select: title, refetchOnWindowFocus: 'always' })",
    'const polling = { refetchInterval: 1000 }; useQuery({ ...polling, select: title, refetchInterval: false })',
    'const off = { refetchInterval: false }; useQuery({ select: title, refetchInterval: 500, ...off })',
    'const options = { ...opts, select: n => n.title }; useQuery({ ...options })',
    'const options = { ...opts, select: n => n.title }; useQuery(options)',
    'const poll = { refetchInterval: 500 }; useQuery({ ...poll, select: title, ...{ enabled: false } })',
  ])('allows a subscription without a forced read: %s', async (code) => {
    expect(await hits(code)).toEqual([])
  })

  it.each([
    'useQuery({ ...widgetsQueries.list(), select: rows => rows.map(row => row) })',
    'useQuery({ ...options, select: rows => rows.map(row => ({ ...row })) })',
    'const copy = row => row; useQuery({ ...options, select: rows => rows.map(copy) })',
    'useQuery({ ...options, select: rows => Array.from(rows, row => row) })',
    'useQuery({ ...widgetsQueries.list(), select: rows => rows.slice() })',
    'useQuery({ ...options, select: rows => rows.slice(0) })',
    'useQuery({ ...options, select: rows => { const all = rows; return all.slice(0, undefined) } })',
    'useQuery({ ...options, select: rows => Array.from(rows) })',
    'useQuery({ ...notesQueries.detail(id), select: note => structuredClone(note) })',
    'useQuery({ ...options, select: structuredClone })',
    'useQuery({ ...options, select: note => ({ copy: globalThis.structuredClone(note) }) })',
    'const copy = structuredClone; useQueries({ queries: [{ ...options, select: n => copy(n) }] })',
    'useQuery({ ...options, select: note => Object.assign({}, note) })',
    'useQuery({ ...options, select: note => Object.fromEntries(Object.entries(note)) })',
    'useQuery({ ...options, select: note => { const entries = Object.entries(note); return Object.fromEntries(entries) } })',
    'useQuery({ ...options, select: rows => rows.concat() })',
    'useQuery({ ...options, select: rows => [].concat(rows) })',
    'useQuery({ ...options, select: rows => rows.toSorted(byTitle) })',
    'useQuery({ ...options, select: rows => rows.toReversed() })',
    'useQuery({ ...options, select: rows => [...rows].sort(byTitle) })',
    'useQuery({ ...options, select: rows => rows.concat().reverse() })',
  ])('reports a whole-row copy: %s', async (code) => {
    expect(await hits(code)).toEqual([expect.stringContaining('Subscribe through a module hook')])
  })

  it.each([
    'useQuery({ ...widgetsQueries.list(), select: rows => rows.map(row => row.title) })',
    'useQuery({ ...options, select: rows => rows.map(row => row.title).slice() })',
    'useQuery({ ...options, select: rows => rows.slice(0, 3) })',
    'useQuery({ ...options, select: rows => rows.slice(1) })',
    'useQuery({ ...options, select: rows => Array.from(rows, row => row.title) })',
    'useQuery({ ...options, select: note => structuredClone({ title: note.title }) })',
    'useQuery({ ...options, select: note => structuredClone(note.title) })',
    'useQuery({ ...options, select: note => Object.assign({}, { title: note.title }) })',
    'useQuery({ ...options, select: note => Object.fromEntries(Object.entries({ title: note.title })) })',
    'useQuery({ ...options, select: note => fields.structuredClone(note) })',
    'useQuery({ ...options, select: rows => rows.map(row => row.title).concat() })',
    'useQuery({ ...options, select: rows => rows.toSorted(byTitle).map(row => row.title) })',
    'useQuery({ ...options, select: rows => rows.map(row => row.title).toReversed() })',
  ])('allows field copies and unrelated helpers: %s', async (code) => {
    expect(await hits(code)).toEqual([])
  })

  it.each([
    `function View() { const query = ${disabledQuery}; if (query.fetchStatus === 'idle' && !query.data) void query.refetch(); return null }`,
    `const View = () => { const { refetch: retry } = ${disabledQuery}; void retry(); return null }`,
    `const query = ${disabledQuery}; void query.refetch()`,
    `function View() { const [item] = ${group}; function load() { void item.refetch() } load(); return null }`,
    `function View() { const query = ${paged}; useMemo(() => query.fetchNextPage(), []); return null }`,
    'function View() { const list = useNotesList(filter); void list.refetch(); return null }',
    'function View() { const client = useQueryClient(); void client.invalidateQueries(); return null }',
  ])('reports a query started during render: %s', async (code) => {
    expect(await hits(code)).toEqual([expect.stringContaining('Start the read in the route loader')])
  })

  it.each([
    `const [{ data, refetch }] = ${group}; useEffect(() => { void refetch() }, [refetch])`,
    `const results = ${group}; const [{ refetch: retry }] = results; useEffect(() => void retry(), [retry])`,
    `const [query] = ${group}; useLayoutEffect(() => void query.refetch(), [query])`,
    `const results = ${group}; useEffect(() => void results[0].refetch(), [results])`,
    `const { refetch } = ${group}[0]; useEffect(() => void refetch(), [refetch])`,
    `const [query] = ${group}; const { refetch } = query; useEffect(() => setTimeout(refetch, 50), [])`,
    "import { useSuspenseQueries as group } from '@tanstack/react-query'; const [item] = group({ queries: [{ ...opts, select: title }] }); useEffect(() => void item.refetch(), [])",
    "const { refetch } = useNotesList({ sort: 'newest' }); useEffect(() => { void refetch() }, [refetch])",
    "import { useTasksList as useTasks } from '../../hooks/use-tasks'; const tasks = useTasks(); useEffect(() => void tasks.refetch(), [])",
    `const query = ${paged}; useEffect(() => void query.fetchNextPage(), [query])`,
    `const { fetchNextPage: load } = ${paged}; useEffect(() => void load(), [load])`,
    `const { fetchPreviousPage } = ${paged}; useLayoutEffect(() => void fetchPreviousPage(), [])`,
    'const list = useNotesList(filter); const load = () => list.fetchNextPage(); useEffect(load, [load])',
    `const { data, refetch } = ${disabledQuery}; useEffect(() => { void refetch() }, [refetch])`,
    `const { refetch } = ${disabledQuery}; useEffect(() => { const timer = setTimeout(() => void refetch(), 300); return () => clearTimeout(timer) }, [refetch])`,
    `const { refetch } = ${disabledQuery}; useEffect(() => window.setTimeout(refetch, 300), [refetch])`,
    `const query = ${disabledQuery}; const load = () => query.refetch(); useEffect(() => setInterval(load, 500), [load])`,
    `const query = ${disabledQuery}; useLayoutEffect(() => queueMicrotask(query.refetch), [query])`,
    `const list = ${paged}; useEffect(() => requestAnimationFrame(() => list.fetchNextPage()), [list])`,
    `const { refetch } = ${disabledQuery}; useEffect(() => void Promise.resolve().then(() => refetch()), [refetch])`,
    `const { refetch } = ${disabledQuery}; const load = () => void refetch(); useEffect(load, [refetch])`,
    `const { refetch } = ${disabledQuery}; const load = () => void refetch(); useEffect(() => load(), [load])`,
    `const { refetch } = ${disabledQuery}; const load = useCallback(() => void refetch(), [refetch]); useEffect(load, [load])`,
    `const query = ${disabledQuery}; useLayoutEffect(load, [query]); function load() { void query.refetch() }`,
    `const { refetch: retry } = ${disabledQuery}; useEffect(() => void retry(), [retry])`,
    `const query = ${disabledQuery}; React.useEffect(() => { void query.refetch() }, [query])`,
    `const query = ${disabledQuery}; const { refetch } = query; useEffect(() => void refetch(), [refetch])`,
    `import { useEffect as effect } from 'react'; const query = ${disabledQuery}; effect(() => void query.refetch(), [])`,
    'useEffect(() => { void client.invalidateQueries({ queryKey: notesKeys.all }) }, [client])',
    "useEffect(() => { void client.resetQueries({ queryKey: ['notes'] }) }, [client])",
    'const reset = () => client.resetQueries(); useLayoutEffect(() => void reset(), [client])',
    "useLayoutEffect(() => void client.invalidateQueries({ refetchType: 'active' }), [client])",
    "const filters = { refetchType: 'none' }; useEffect(() => client.invalidateQueries({ ...filters, refetchType: 'all' }), [])",
    'const refresh = () => client.invalidateQueries(); useEffect(() => setTimeout(refresh, 50), [])',
  ])('reports a query started in an effect: %s', async (code) => {
    expect(await hits(code)).toEqual([expect.stringContaining('Start the read in the route loader')])
  })

  it.each([
    `function View() { const query = ${disabledQuery}; return <button onClick={() => void query.refetch()}>Retry</button> }`,
    `const View = () => { const { refetch } = ${disabledQuery}; function retry() { void refetch() } return <button onClick={retry}>Retry</button> }`,
    `const [{ refetch }] = ${group}; <button onClick={() => void refetch()}>Retry</button>`,
    `const queries = ${group}; <button onClick={() => void queries[0].refetch()}>Retry</button>`,
    'const [{ refetch }] = useControls(); useEffect(() => refetch(), [])',
    'const controls = useControls(); useEffect(() => controls[0].refetch(), [])',
    'const list = useNotesList(filter); <button onClick={() => void list.refetch()}>Retry</button>',
    `const { fetchNextPage } = ${paged}; <button onClick={() => void fetchNextPage()}>Load more</button>`,
    'const list = useNotesList(filter); const load = () => list.fetchNextPage(); <button onClick={load}>Load more</button>',
    'const pager = getPager(); useEffect(() => pager.fetchNextPage(), [pager])',
    `const { refetch } = ${disabledQuery}; <button onClick={() => void refetch()}>Retry</button>`,
    `const query = ${disabledQuery}; <button onClick={() => void query.refetch()}>Retry</button>`,
    `const { refetch } = ${disabledQuery}; const retry = () => void refetch(); <button onClick={retry}>Retry</button>`,
    `const { refetch } = ${disabledQuery}; <button onClick={() => setTimeout(refetch, 300)}>Retry</button>`,
    `const { refetch } = ${disabledQuery}; useEffect(() => listen('click', () => setTimeout(refetch, 300)), [refetch])`,
    'const refetch = () => {}; useEffect(() => setTimeout(refetch, 300), [])',
    `const { refetch } = ${disabledQuery}; const retry = () => void refetch(); useEffect(() => listen('click', retry), [retry])`,
    `const { refetch } = ${disabledQuery}; const retry = useCallback(() => void refetch(), [refetch]); <button onClick={retry}>Retry</button>`,
    'const refetch = () => {}; useEffect(() => refetch(), [])',
    "useEffect(() => void client.invalidateQueries({ refetchType: 'none' }), [client])",
    "const filters = { refetchType: 'none' } as const; useEffect(() => client.invalidateQueries({ ...filters }), [])",
    'function View() { const client = useQueryClient(); return <button onClick={() => void client.invalidateQueries()}>Retry</button> }',
    'function View() { const client = useQueryClient(); return <button onClick={() => void client.resetQueries()}>Retry</button> }',
    "useEffect(() => void client.resetQueries({ type: 'inactive' }), [client])",
    "const filters = { refetchType: 'active' }; useEffect(() => client.invalidateQueries({ ...filters, refetchType: 'none' }), [])",
    'const client = useQueryClient(); useMutation({ onSuccess: () => client.invalidateQueries() })',
  ])('allows user retries and unrelated callbacks: %s', async (code) => {
    expect(await hits(code)).toEqual([])
  })

  it.each([
    "fetch('/notes')",
    'client.fetchQuery(notesQueries.list())',
    'useEffect(() => { void client.refetchQueries({ queryKey: notesKeys.all }) }, [client])',
    'context.queryClient.infiniteQuery(notesQueries.list())',
    "import { listNotes } from '@/modules/notes/server/notes.functions'",
    'useQuery(notesQueries.detail(id))',
    'useInfiniteQuery({ ...options })',
    'useQuery({ ...options, select: note => note })',
    'useQuery({ ...notesQueries.detail(id), select: compact ? (note) => ({ title: note.title }) : (note) => note })',
    'const whole = useCallback(note => note, []); const pick = compact ? whole : title; useQuery({ ...options, select: pick })',
    'useQuery({ ...options, select: compact ? title : undefined })',
    'useQueries({ queries: [{ ...options, select: compact ? title : other ? title : note => ({ ...note }) }] })',
    'useQuery({ ...options, select: custom ?? (note => note) })',
    'useQuery({ ...options, select: note => note.title ? note : null })',
    'useQuery({ ...options, select: note => note.title ? note.title : note })',
    'useQuery({ ...options, select: note => { if (note.title) return note; return null } })',
    'useQuery({ ...options, select: note => { if (note.title) { return { ...note } } return null } })',
    'useQuery({ ...options, select: note => { switch (note.id) { case 1: return note } } })',
    'useQuery({ ...options, select: note => note.title && note })',
    'useQuery({ ...options, select: note => note.title ?? note })',
    "useQuery({ ...options, select: note => note as Pick<typeof note, 'title'> })",
    'useQuery({ ...options, select: note => [note] })',
    'useQuery({ ...options, select: note => ({ rows: [note!] }) })',
    'useQuery({ ...options, select: note => [{ ...note }] as const })',
    'useQuery({ ...options, select: note => { const copy = note; return [copy] } })',
    'useQuery({ ...options, select: note => note satisfies NoteDto })',
    'useQuery({ ...options, select: note => ({ ...note }) })',
    'const whole = (note: NoteDto) => note; useQuery({ ...options, select: whole })',
    'const selectNote = useCallback((note: NoteDto) => note, []); useQuery({ ...options, select: selectNote })',
    'const whole = (note: NoteDto) => note; useQuery({ ...options, select: React.useCallback(whole, []) })',
    "import { useCallback as memo } from 'react'; useQuery({ ...options, select: memo(note => note, []) })",
    'function whole(note: NoteDto) { return note }; useQuery({ ...options, select: whole })',
    'useQuery({ ...options, select: note => ({ note, label: note.title }) })',
    'useQuery({ ...options, select: note => ({ original: note, label: note.title }) })',
    'useQuery({ ...options, select: note => { const result = { note }; return result } })',
    'useQuery({ ...options, select: ({ ...note }) => note })',
    'useQuery({ ...options, select: (note = fallback) => note })',
    'useQuery({ ...options, select: ({ id, ...rest }) => ({ id, ...rest }) })',
    'useQuery({ ...options, select: ({ id: key, title = "", ...fields } = fallback) => ({ ...fields, key, title }) })',
    'useQuery({ ...options, select: rows => rows.map(({ id, ...rest }) => ({ ...rest, id })) })',
    'useQuery({ ...options, select: ([first, ...others]) => [first, ...others] })',
    'useQuery({ ...options, select: ([...rows]) => rows })',
    'useQuery({ ...options, select: ({ id, ...rest }) => { const more = rest; return { id, ...more } } })',
    'useQuery({ ...options, select(note) { return { ...note, label: note.title } } })',
    'useQuery({ ...options, select: undefined })',
    'useQuery({ ...options, select: note => { return note } })',
    'useQuery({ ...options, select(note) { return note } })',
    'usePrefetchQuery(notesQueries.detail(id))',
    'usePrefetchInfiniteQuery(notesQueries.list())',
    "import { usePrefetchQuery as preload } from '@tanstack/react-query'; preload(options)",
    'useQueries({ queries: [notesQueries.detail(id)] })',
    'useSuspenseQueries({ queries: [{ ...options, select: title }, { ...options }] })',
    'useQueries({ queries: [{ ...options, queryFn, select: title }] })',
    'useSuspenseQuery({ queryKey, queryFn, select: selectTitle })',
    "import { useQuery as read } from '@tanstack/react-query'; read(options)",
  ])('reports %s', async (code) => {
    expect(await hits(code)).not.toHaveLength(0)
  })

  it.each([
    '(note = fallback) => note.title',
    '({ title } = fallback) => title',
    '({ id, ...rest }) => rest',
    '({ id, ...rest }) => ({ id, title: rest.title })',
    '({ id, title, ...rest }) => ({ id, ...rest })',
    '({ id, ...rest }) => compact ? id : rest',
    '([first, ...others]) => others',
    '([, ...tail]) => tail',
  ])('allows a partial selection with defaults or rest: %s', async (selector) => {
    expect(await hits(`useQuery({ ...options, select: ${selector} })`)).toEqual([])
  })

  it('allows a loader to start a query and a view to select the title or use a module hook', async () => {
    expect(await hits('context.queryClient.query(options)', 'src/routes/probe.tsx')).toEqual([])
    expect(await hits('useQuery({ ...options, select: note => note.title })')).toEqual([])
    expect(await hits('useQuery({ ...options, select: compact ? n => n.id : n => n.title })')).toEqual([])
    expect(
      await hits('const title = n => n.title; useQuery({ ...options, select: custom ?? title })'),
    ).toEqual([])
    expect(await hits('useQuery({ ...options, select: note => note.title ? note.title : null })')).toEqual([])
    expect(await hits('useQuery({ ...options, select: note => note && note.title })')).toEqual([])
    expect(
      await hits(
        'useQuery({ ...options, select: note => { if (note.title) return note.title; return null } })',
      ),
    ).toEqual([])
    expect(
      await hits(
        'useQuery({ ...options, select: note => { function inner() { return note } return note.title } })',
      ),
    ).toEqual([])
    expect(await hits('useQuery({ ...options, select: note => [note.title] as const })')).toEqual([])
    expect(await hits('useQuery({ ...options, select: note => (note as NoteDto).title })')).toEqual([])
    expect(
      await hits('const title = (note: NoteDto) => note.title; useQuery({ ...options, select: title })'),
    ).toEqual([])
    expect(
      await hits(
        'const title = useCallback((note: NoteDto) => note.title, []); useQuery({ ...options, select: title })',
      ),
    ).toEqual([])
    expect(await hits('useQuery({ ...options, select: ({ title }) => title })')).toEqual([])
    expect(await hits('useQuery({ ...options, select: note => ({ title: note.title }) })')).toEqual([])
    expect(await hits('useQuery({ ...options, select: note => { return note.title } })')).toEqual([])
    expect(await hits('useQueries({ queries: [{ ...options, select: n => n.title }] })')).toEqual([])
    expect(await hits('useNotesList(filter)')).toEqual([])
  })
})
