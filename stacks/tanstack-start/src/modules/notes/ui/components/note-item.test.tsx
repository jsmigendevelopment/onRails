import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToString } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

import { notesKeys } from '@/modules/notes/hooks/notes-queries'

import { NoteItem } from './note-item'

vi.mock('@tanstack/react-router', () => ({ Link: 'a' }))
vi.mock('@/modules/notes/server/notes.functions', () => ({}))

it('AC-2324-2: only the note being renamed disables its actions', async () => {
  const client = new QueryClient()
  const mutation = client.getMutationCache().build(client, {
    mutationKey: notesKeys.all,
    mutationFn: async (input: { id: string }) => input.id,
  })
  const pending = mutation.execute({ id: 'a' })
  const render = (id: string) =>
    renderToString(
      <QueryClientProvider client={client}>
        <NoteItem note={{ id, title: id }} />
      </QueryClientProvider>,
    )
  expect(render('a').match(/<button[^>]* disabled=""/g)).toHaveLength(2)
  expect(render('b')).not.toContain('disabled=""')
  await pending
  expect(render('a')).not.toContain('disabled=""')
})
