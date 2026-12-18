import { InfiniteQueryObserver, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToString } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

import { listNotes, renameNote } from '../server/notes.functions'
import { notesQueries } from './notes-queries'
import { useRenameNote } from './use-notes'

vi.mock('../server/notes.functions', () => ({ listNotes: vi.fn(), renameNote: vi.fn() }))

function renameAction(client: QueryClient) {
  const actions: ReturnType<typeof useRenameNote>['mutateAsync'][] = []
  function Probe() {
    actions.push(useRenameNote().mutateAsync)
    return null
  }
  renderToString(
    <QueryClientProvider client={client}>
      <Probe />
    </QueryClientProvider>,
  )
  return actions[0]!
}

function response() {
  let release!: () => void
  const saved = new Promise<void>((resolve) => {
    release = resolve
  })
  return { saved, release }
}

it.each(['simultaneous', 'staggered'])(
  'AC-2324-1: %s saves refresh a filtered list once both writes finish',
  async (order) => {
    vi.clearAllMocks()
    const client = new QueryClient()
    const notes = ['a', 'b'].map((id) => ({ id, title: 'Old ' + id, createdAt: 1, updatedAt: 1 }))
    const options = notesQueries.list({ q: 'old', sort: 'newest' })
    client.setQueryData(options.queryKey, {
      pages: [{ items: notes, nextCursor: null }],
      pageParams: [undefined],
    })
    const list = new InfiniteQueryObserver(client, { ...options, staleTime: Infinity })
    const unsubscribe = list.subscribe(() => undefined)
    const first = response()
    const second = order === 'simultaneous' ? first : response()
    vi.mocked(renameNote).mockImplementation(async ({ data }) => {
      await (data.id === 'a' ? first : second).saved
      return { ok: true, data: { ...data, createdAt: 1, updatedAt: 2 } }
    })
    vi.mocked(listNotes).mockResolvedValue({ ok: true, data: { items: [], nextCursor: null } })

    const writes = notes.map(({ id }) => renameAction(client)({ id, title: 'New ' + id }))
    await vi.waitFor(() => expect(renameNote).toHaveBeenCalledTimes(2))
    expect(list.getCurrentResult().data?.pages[0]?.items.map((n) => n.title)).toEqual(['New a', 'New b'])
    expect(listNotes).not.toHaveBeenCalled()
    first.release()
    if (order === 'staggered') {
      await writes[0]
      expect(listNotes).not.toHaveBeenCalled()
      second.release()
    }
    await Promise.all(writes)
    await vi.waitFor(() => expect(list.getCurrentResult().data?.pages[0]?.items).toEqual([]))
    expect(listNotes).toHaveBeenCalledTimes(1)
    unsubscribe()
  },
)
