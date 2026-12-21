import type { SearchSchemaInput } from '@tanstack/react-router'

// The route-level parsers: /notes's search params and /notes/$noteId's params. Routes run these
// on every match, so they ship in the entry chunk with the route tree, on every page. They are
// plain functions, not Zod: a schema library there costs every page about 10 KB gzip. The server
// still checks every input with the full Zod schemas (schemas.ts).

/** The list orders, shared with the server's input schema (schemas.ts). */
export const NOTE_SORTS = ['newest', 'oldest'] as const
type NoteSort = (typeof NOTE_SORTS)[number]

/**
 * The order /notes shows when its URL names none, and the one place an app changes it: the URL
 * parser, the values the route strips, the server's browse schema and the list's query key all
 * read it. The "More notes" aside asks for the newest whatever this is.
 */
export const DEFAULT_NOTE_SORT: NoteSort = 'newest'

/** The same limit as `noteFilter` in schemas.ts. */
const MAX_FILTER = 100
/** How many pages a link may ask the loader for. */
const MAX_PAGE = 10

/** The /notes search params, after parsing. */
export interface NotesSearch {
  q?: string | undefined
  sort: NoteSort
  page: number
}

/** What a link may hold: any field can be left out. */
type NotesSearchInput = {
  q?: string | undefined
  sort?: NoteSort | undefined
  page?: number | undefined
} & SearchSchemaInput

const isSort = (value: unknown): value is NoteSort => NOTE_SORTS.some((sort) => sort === value)

function parseFilter(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  return text && text.length <= MAX_FILTER ? text : undefined
}

function parsePage(value: unknown): number {
  const page = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return typeof page === 'number' && Number.isInteger(page) && page >= 1 && page <= MAX_PAGE ? page : 1
}

/**
 * The /notes URL reader and the values the route leaves out of the URL, built around one default
 * order so the two can't disagree. Exported so the defaults test can build an app's override.
 */
export function notesSearchFor(defaultSort: NoteSort) {
  return {
    /**
     * The /notes URL: `?q=milk&sort=oldest&page=2`. A bad value falls back to its default instead
     * of failing the page, so an old or hand-edited link still opens. `page` is how many pages of
     * the list are shown, capped so a link can't make the loader fetch an unbounded list. Links
     * may leave any field out (the input type), and readers always get all three (the result).
     */
    parseNotesSearch: (raw: NotesSearchInput): NotesSearch => {
      // The URL can hold anything: read each field as unknown, whatever the input type says.
      const input: Record<string, unknown> = raw
      return {
        q: parseFilter(input.q),
        sort: isSort(input.sort) ? input.sort : defaultSort,
        page: parsePage(input.page),
      }
    },
    /** Stripped from the URL when they match, so /notes stays /notes and an explicit other order stays. */
    notesSearchDefaults: { sort: defaultSort, page: 1 },
  }
}

export const { parseNotesSearch, notesSearchDefaults } = notesSearchFor(DEFAULT_NOTE_SORT)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** `/notes/$noteId`: anything but a UUID is not a note, so the route doesn't match (a 404). */
export const parseNoteParams = ({ noteId }: { noteId: string }) => (UUID.test(noteId) ? { noteId } : false)
