import { QueryClient } from '@tanstack/react-query'
import { stripSearchParams } from '@tanstack/react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type * as NotesQueries from './hooks/notes-queries'
import type * as NotesSearch from './search'
import type { NoteSort } from './types'

// One default order for /notes (DEFAULT_NOTE_SORT in search.ts). An app that changes it must get
// the same order from the URL parser, the values the route strips (routes/notes.tsx passes
// `notesSearchDefaults` to the router's own stripSearchParams, run here), the server's browse
// schema and the list's query key, while an explicit choice and the "More notes" aside are kept.

const listNotes = vi.fn<(input: { data: unknown }) => Promise<unknown>>(async () => ({
  ok: true,
  data: { items: [], nextCursor: null },
}))

/** Notes as an app with `sort` as its default would load it: the real modules, one constant changed. */
async function notesWithDefault(sort: NoteSort | undefined) {
  vi.resetModules()
  vi.doMock('./server/notes.functions', () => ({ listNotes, getNote: vi.fn() }))
  if (sort)
    vi.doMock('./search', async (importOriginal) => {
      const real = await importOriginal<typeof NotesSearch>()
      // The override an app makes: the constant, and the parser and defaults built from it.
      return { ...real, DEFAULT_NOTE_SORT: sort, ...real.notesSearchFor(sort) }
    })
  const search = await import('./search')
  const { browseNotesInput } = await import('./schemas')
  const { notesQueries } = await import('./hooks/notes-queries')
  const strip = stripSearchParams<NotesSearch.NotesSearch>(search.notesSearchDefaults)
  return {
    search,
    browseNotesInput,
    notesQueries,
    /** What the router does to a URL: parse it, then leave out what equals the defaults. */
    url: (raw: Record<string, unknown>) => {
      const parsed = search.parseNotesSearch(raw as Parameters<typeof search.parseNotesSearch>[0])
      return { parsed, kept: strip({ search: parsed, next: (next) => next }) }
    },
  }
}

/** What the list's fetcher sent to the server function. */
async function sent(options: ReturnType<typeof NotesQueries.notesQueries.list>) {
  listNotes.mockClear()
  await new QueryClient().fetchInfiniteQuery(options)
  return listNotes.mock.calls.at(-1)?.[0].data
}

afterEach(() => {
  vi.doUnmock('./search')
  vi.doUnmock('./server/notes.functions')
  vi.resetModules()
})

describe('AC-3244-1 (AC-3144-R8-1): Notes has one validated default sort', () => {
  it('with the built-in newest default, every layer agrees and /notes stays /notes', async () => {
    const notes = await notesWithDefault(undefined)
    expect(notes.search.DEFAULT_NOTE_SORT).toBe('newest')
    expect(notes.url({})).toEqual({ parsed: { sort: 'newest', page: 1 }, kept: {} })
    expect(notes.url({ sort: 'oldest' }).kept).toEqual({ sort: 'oldest' })
    expect(notes.browseNotesInput.parse({}).sort).toBe('newest')
    expect(notes.notesQueries.list().queryKey).toEqual(['notes', 'list', { sort: 'newest', limit: 20 }])
  })

  it('with an oldest override, an absent sort means oldest in the URL, schema and query key', async () => {
    const notes = await notesWithDefault('oldest')
    expect(notes.url({})).toEqual({ parsed: { sort: 'oldest', page: 1 }, kept: {} })
    expect(notes.browseNotesInput.parse({})).toEqual({ sort: 'oldest', limit: 20 })
    const list = notes.notesQueries.list()
    expect(list.queryKey).toEqual(['notes', 'list', { sort: 'oldest', limit: 20 }])
    expect(await sent(list)).toMatchObject({ sort: 'oldest' })
  })

  it('with an oldest override, an explicit newest choice survives every layer', async () => {
    const notes = await notesWithDefault('oldest')
    const { parsed, kept } = notes.url({ sort: 'newest', page: '2' })
    expect(parsed).toEqual({ sort: 'newest', page: 2 })
    // Not the default any more, so it stays in the URL instead of being stripped away.
    expect(kept).toEqual({ sort: 'newest', page: 2 })
    expect(notes.browseNotesInput.parse({ sort: 'newest' }).sort).toBe('newest')
    const list = notes.notesQueries.list({ sort: parsed.sort })
    expect(list.queryKey).toEqual(['notes', 'list', { sort: 'newest', limit: 20 }])
    // A different key from the default list, so a cached oldest page is never shown for it.
    expect(list.queryKey).not.toEqual(notes.notesQueries.list().queryKey)
    expect(await sent(list)).toMatchObject({ sort: 'newest' })
  })

  it('with an oldest override, an invalid sort falls back to oldest and the schema refuses it', async () => {
    const notes = await notesWithDefault('oldest')
    expect(notes.url({ sort: 'title' })).toEqual({ parsed: { sort: 'oldest', page: 1 }, kept: {} })
    expect(notes.browseNotesInput.safeParse({ sort: 'title' }).success).toBe(false)
  })

  it.each([undefined, 'oldest'] as const)(
    'with default %s, More notes still requests the newest five',
    async (sort) => {
      const notes = await notesWithDefault(sort)
      const recent = notes.notesQueries.recent()
      expect(recent.queryKey).toEqual(['notes', 'list', { sort: 'newest', limit: 5 }])
      expect(await sent(recent)).toEqual({ cursor: undefined, limit: 5, q: undefined, sort: 'newest' })
    },
  )
})
