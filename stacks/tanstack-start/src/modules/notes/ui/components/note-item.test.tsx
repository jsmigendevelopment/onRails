import { InfiniteQueryObserver, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { renderToString } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

import { notesQueries } from '@/modules/notes/hooks/notes-queries'
import { useRenameNote } from '@/modules/notes/hooks/use-notes'
import { listNotes, renameNote } from '@/modules/notes/server/notes.functions'

import { NoteItem } from './note-item'

vi.mock('@/modules/notes/server/notes.functions', () => ({ renameNote: vi.fn(), listNotes: vi.fn() }))

function renameMutation(client: QueryClient) {
  const capture = vi.fn<(mutation: ReturnType<typeof useRenameNote>) => void>()
  function Probe() {
    capture(useRenameNote())
    return null
  }
  renderToString(
    <QueryClientProvider client={client}>
      <Probe />
    </QueryClientProvider>,
  )
  const mutation = capture.mock.calls[0]?.[0]
  if (!mutation) throw new Error('No rename mutation')
  return mutation
}

it('AC-2324-2: only the row being renamed disables its actions', async () => {
  const client = new QueryClient()
  const first = { id: 'a', title: 'Milk', createdAt: 1, updatedAt: 1 }
  const second = { ...first, id: 'b', title: 'Bread' }
  const routeTree = createRootRoute({
    component: () => (
      <ul>
        <NoteItem note={first} />
        <NoteItem note={second} />
      </ul>
    ),
  })
  const router = createRouter({ routeTree, history: createMemoryHistory() })
  await router.load()
  const mutation = renameMutation(client)
  vi.mocked(renameNote).mockResolvedValue({ ok: true, data: first })
  const result = mutation.mutateAsync({ id: first.id, title: 'New' })
  const html = renderToString(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await result
  const rows = html.match(/<li\b.*?<\/li>/g)
  expect(rows?.[0]).toContain('Milk')
  expect(rows?.[0]?.match(/ disabled=/g)).toHaveLength(2)
  expect(rows?.[1]).toContain('Bread')
  expect(rows?.[1]).not.toContain(' disabled=')
})

it('AC-2324-1: simultaneous saves refresh an active filtered list once both edits finish', async () => {
  const client = new QueryClient()
  const options = notesQueries.list({ q: 'old', sort: 'newest' })
  const items = ['a', 'b'].map((id) => ({ id, title: 'Old', createdAt: 1, updatedAt: 1 }))
  client.setQueryData(options.queryKey, { pages: [{ items, nextCursor: null }], pageParams: [undefined] })
  const observer = new InfiniteQueryObserver(client, { ...options, staleTime: Infinity })
  const unsubscribe = observer.subscribe(() => undefined)
  vi.mocked(listNotes).mockResolvedValue({ ok: true, data: { items: [], nextCursor: null } })
  let complete: () => void = () => undefined
  const release = new Promise<void>((resolve) => {
    complete = resolve
  })
  vi.mocked(renameNote)
    .mockClear()
    .mockImplementation(async ({ data }) => {
      await release
      return { ok: true, data: { ...data, createdAt: 1, updatedAt: 2 } }
    })
  const rename = renameMutation(client)
  const writes = items.map(({ id }) => rename.mutateAsync({ id, title: 'New' }))
  await vi.waitFor(() => expect(renameNote).toHaveBeenCalledTimes(2))
  complete()
  await Promise.all(writes)
  unsubscribe()
  expect(observer.getCurrentResult().data?.pages[0]?.items).toEqual([])
  expect(listNotes).toHaveBeenCalledTimes(1)
})
