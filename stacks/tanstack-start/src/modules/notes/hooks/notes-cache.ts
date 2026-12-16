import type { InfiniteData, QueryClient } from '@tanstack/react-query'

import type { Page } from '@/lib/page'

import type { NoteDto } from '../types'
import { notesKeys } from './notes-queries'

/** The part of the QueryClient the optimistic updates use (a real client in the tests too). */
export type NotesCache = Pick<
  QueryClient,
  'cancelQueries' | 'getQueriesData' | 'setQueriesData' | 'setQueryData'
>

type Lists = InfiniteData<Page<NoteDto>, string | undefined>

const LISTS = notesKeys.lists()
const DETAILS = notesKeys.details()

// Use the server's list order so rollback still works after neighbouring notes are removed.
function restoreRow(items: NoteDto[], note: NoteDto, oldestFirst: boolean) {
  const index = items.findIndex((row) => {
    if (row.createdAt !== note.createdAt)
      return oldestFirst ? row.createdAt > note.createdAt : row.createdAt < note.createdAt
    return oldestFirst ? row.id > note.id : row.id < note.id
  })
  return items.toSpliced(index < 0 ? items.length : index, 0, note)
}

/** Cancel old reads, then save just this row's position and value in each cached copy. */
async function optimistic(cache: NotesCache, id: string, title?: string): Promise<() => void> {
  await cache.cancelQueries({ queryKey: notesKeys.all })
  const undo: (() => void)[] = []
  for (const [key, list] of cache.getQueriesData<Lists>({ queryKey: LISTS })) {
    const filter = key[LISTS.length]
    const oldestFirst =
      typeof filter === 'object' && filter !== null && 'sort' in filter && filter.sort === 'oldest'
    list?.pages.forEach(({ items }, pageIndex) => {
      const note = items.find((row) => row.id === id)
      if (!note) return
      undo.push(() =>
        cache.setQueryData<Lists>(key, (current) => {
          if (!current) return
          if (title === undefined && current.pages.some((p) => p.items.some((row) => row.id === id))) return
          const pages = current.pages.map((page, i) => {
            if (title !== undefined)
              return { ...page, items: page.items.map((row) => (row.id === id ? note : row)) }
            if (i !== pageIndex) return page
            return { ...page, items: restoreRow(page.items, note, oldestFirst) }
          })
          return { ...current, pages }
        }),
      )
    })
  }
  cache.setQueriesData<Lists>(
    { queryKey: LISTS },
    (data) =>
      data && {
        ...data,
        pages: data.pages.map((page) => ({
          ...page,
          items: page.items.flatMap((row) =>
            row.id !== id ? [row] : title === undefined ? [] : [{ ...row, title }],
          ),
        })),
      },
  )
  if (title !== undefined) {
    const detail = { queryKey: [...DETAILS, id] }
    for (const [key, note] of cache.getQueriesData<NoteDto>(detail)) {
      if (note) undo.push(() => cache.setQueryData<NoteDto>(key, (current) => current && note))
    }
    cache.setQueriesData<NoteDto>(detail, (note) => note && { ...note, title })
  }
  return () => undo.forEach((restore) => restore())
}

/** A rename shows the new title at once. Worth it: quick, and almost always accepted. */
export const optimisticRename = (cache: NotesCache, input: { id: string; title: string }) =>
  optimistic(cache, input.id, input.title.trim())

/** A delete takes the note out of every list at once. The note's own page waits for the server. */
export const optimisticDelete = (cache: NotesCache, input: { id: string }) => optimistic(cache, input.id)
