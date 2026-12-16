import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { __plural__Copy as copy } from '@/modules/__mod__/copy'
import { __plural__Queries, useDelete__Single__ } from '@/modules/__mod__/hooks/use-__mod__'
import { delete__Single__ } from '@/modules/__mod__/server/__mod__.functions'
import type { __Single__Dto } from '@/modules/__mod__/types'

import { __Plural__Section, __Plural__Skeleton } from './__mod__-section'

// The server functions are the network edge: the section renders from data already in the cache.
vi.mock('@/modules/__mod__/server/__mod__.functions', () => ({
  list__Plural__: vi.fn(),
  create__Single__: vi.fn(),
  delete__Single__: vi.fn(),
}))

const item = (title: string): __Single__Dto => ({ id: `id-${title}`, title, createdAt: 1, updatedAt: 1 })

function render(items: __Single__Dto[], client = new QueryClient()) {
  client.setQueryData(__plural__Queries.list().queryKey, items)
  return renderToString(
    <QueryClientProvider client={client}>
      <__Plural__Section />
    </QueryClientProvider>,
  )
}

describe('__words__ section', () => {
  it('shows each __word__ with its delete button', () => {
    const html = render([item('First'), item('Second')])
    expect(html).toContain('First')
    expect(html).toContain(`aria-label="${copy.delete} Second"`)
    expect(html).not.toContain(copy.emptyTitle)
  })

  it('AC-2324-2: a pending delete disables only its own row', async () => {
    const client = new QueryClient()
    const capture = vi.fn<(mutation: ReturnType<typeof useDelete__Single__>) => void>()
    function Probe() {
      capture(useDelete__Single__())
      return null
    }
    renderToString(<QueryClientProvider client={client}><Probe /></QueryClientProvider>)
    const remove = capture.mock.calls[0]?.[0]
    if (!remove) throw new Error('No delete mutation')
    const first = item('First')
    let finish: () => void = () => undefined
    const response = new Promise<void>((resolve) => { finish = resolve })
    vi.mocked(delete__Single__).mockImplementation(async () => {
      await response
      return { ok: true, data: { id: first.id } }
    })
    const pending = remove.mutateAsync({ id: first.id })
    await vi.waitFor(() => expect(delete__Single__).toHaveBeenCalledWith({ data: { id: first.id } }))
    const html = render([first, item('Second')], client)
    finish()
    await pending
    const rows = html.match(/<li\b.*?<\/li>/g)
    expect(rows?.[0]).toContain('First')
    expect(rows?.[0]).toContain(' disabled=')
    expect(rows?.[1]).toContain('Second')
    expect(rows?.[1]).not.toContain(' disabled=')
  })

  it('shows the empty state and the add form when there are none', () => {
    const html = render([])
    expect(html).toContain(copy.emptyTitle)
    expect(html).toContain(copy.newLabel)
  })

  it('has a skeleton in the loaded layout’s shape: title, label, field and three rows', () => {
    const html = renderToString(<__Plural__Skeleton />)
    expect(html.match(/data-slot="skeleton"/g)).toHaveLength(6)
    expect(html).toContain(copy.loading)
  })
})
