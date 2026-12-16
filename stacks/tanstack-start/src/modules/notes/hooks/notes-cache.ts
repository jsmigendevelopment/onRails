import type { InfiniteData, QueryClient } from '@tanstack/react-query'

import type { Page } from '@/lib/page'

import type { NoteDto } from '../types'
import { notesKeys } from './notes-queries'

export type NotesCache = Pick<QueryClient, 'cancelQueries' | 'getQueriesData' | 'setQueryData'>
type Lists = InfiniteData<Page<NoteDto>, string | undefined>

function changeRow(data: Lists, id: string, title?: string): Lists {
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      items: page.items.flatMap((note) => {
        if (note.id !== id) return [note]
        return title === undefined ? [] : [{ ...note, title }]
      }),
    })),
  }
}

// Deletes can settle in either order. Restore by the server's (createdAt, id) order,
// even when the previous neighbour is missing. Never bring back a dropped page.
function reinsert(data: Lists, cursor: string | undefined, note: NoteDto, oldest: boolean): Lists {
  if (data.pages.some((page) => page.items.some((item) => item.id === note.id))) return data
  const pages = data.pages.map((page, index) => {
    if (data.pageParams[index] !== cursor) return page
    const items = [...page.items]
    const next = items.findIndex((item) => {
      const later = item.createdAt === note.createdAt ? item.id > note.id : item.createdAt > note.createdAt
      return later === oldest
    })
    items.splice(next < 0 ? items.length : next, 0, note)
    return { ...page, items }
  })
  return { ...data, pages }
}

async function optimistic(cache: NotesCache, id: string, title?: string): Promise<() => void> {
  await cache.cancelQueries({ queryKey: notesKeys.all })
  const undo: (() => void)[] = []
  for (const [key, data] of cache.getQueriesData<Lists>({ queryKey: notesKeys.lists() })) {
    if (!data) continue
    const index = data.pages.findIndex((page) => page.items.some((item) => item.id === id))
    const note = data.pages[index]?.items.find((item) => item.id === id)
    if (!note) continue
    const cursor = data.pageParams[index]
    const filter = key[2]
    const oldest = !!filter && typeof filter === 'object' && 'sort' in filter && filter.sort === 'oldest'
    cache.setQueryData(key, changeRow(data, id, title))
    undo.push(() =>
      cache.setQueryData<Lists>(key, (current) => {
        if (!current) return
        return title === undefined
          ? reinsert(current, cursor, note, oldest)
          : changeRow(current, id, note.title)
      }),
    )
  }
  // A delete leaves the detail page alone until the server confirms it.
  if (title !== undefined) {
    for (const [key, note] of cache.getQueriesData<NoteDto>({ queryKey: [...notesKeys.details(), id] })) {
      if (!note) continue
      cache.setQueryData(key, { ...note, title })
      undo.push(() =>
        cache.setQueryData<NoteDto>(key, (current) => current && { ...current, title: note.title }),
      )
    }
  }
  return () => undo.forEach((restore) => restore())
}

export const optimisticRename = (cache: NotesCache, input: { id: string; title: string }) =>
  optimistic(cache, input.id, input.title.trim())

export const optimisticDelete = (cache: NotesCache, input: { id: string }) => optimistic(cache, input.id)
