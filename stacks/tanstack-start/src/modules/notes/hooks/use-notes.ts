// The hooks components use: the list, and the writes. Kept apart from notes-queries.ts because
// routes import that one in their loaders, which ship in the entry chunk; these (and the toast
// they show) load with the notes pages only.
import {
  type InfiniteData,
  type QueryClient,
  useInfiniteQuery,
  useIsMutating,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'

import { showErrorToast } from '@/components/error-toast'
import { call } from '@/lib/api-call'
import type { Page } from '@/lib/page'
import { TURNSTILE_HEADER } from '@/lib/turnstile'

import { createNote, deleteNote, renameNote } from '../server/notes.functions'
import type { CreateNoteInput, DeleteNoteInput, NoteDto, RenameNoteInput } from '../types'
import { type NotesCache, optimisticDelete, optimisticRename } from './notes-cache'
import { notesKeys, type NotesListFilter, notesQueries } from './notes-queries'

export const selectNoteRows = (data: InfiniteData<Page<NoteDto>>) =>
  data.pages.flatMap((page) => page.items.map(({ id, title }) => ({ id, title })))

export const useNotesList = (filter: NotesListFilter) =>
  useInfiniteQuery({ ...notesQueries.list(filter), select: selectNoteRows })

// The rename form unmounts on submit. Its mutation stays in the client until the request settles.
export const useNotePending = (id: string) =>
  useIsMutating({
    mutationKey: notesKeys.all,
    predicate: ({ state: { variables } }) =>
      typeof variables === 'object' && variables !== null && 'id' in variables && variables.id === id,
  }) > 0

/** An optimistic write: the cache change, and the toast's title if the server says no. */
interface Optimistic<I> {
  apply: (cache: NotesCache, input: I) => Promise<() => void>
  failed: string
}

// A refetch during another optimistic edit could overwrite that edit. Count settlements ourselves:
// two onSettled callbacks can both see both mutations as pending in the mutation cache.
const outstanding = new WeakMap<QueryClient, number>()

function useNotesMutation<I, O>(send: (input: I) => Promise<O>, optimistic?: Optimistic<I>) {
  const client = useQueryClient()
  const mutation = useMutation({
    mutationKey: notesKeys.all,
    mutationFn: send,
    onMutate: async (input) => {
      outstanding.set(client, (outstanding.get(client) ?? 0) + 1)
      return optimistic?.apply(client, input)
    },
    onError: (error, input, rollback) => {
      if (!optimistic) return
      rollback?.()
      showErrorToast(optimistic.failed, error, () => mutation.mutate(input))
    },
    onSettled: () => {
      const remaining = (outstanding.get(client) ?? 1) - 1
      if (remaining > 0) {
        outstanding.set(client, remaining)
        return
      }
      outstanding.delete(client)
      return client.invalidateQueries({ queryKey: notesKeys.all })
    },
  })
  return mutation
}

/** `humanToken` is the Turnstile token from `useTurnstile()`, sent as a header (absent when off). */
export const useCreateNote = () =>
  useNotesMutation(({ humanToken, ...data }: CreateNoteInput & { humanToken?: string | undefined }) =>
    call(() => createNote({ data, headers: humanToken ? { [TURNSTILE_HEADER]: humanToken } : undefined })),
  )
export const useRenameNote = () =>
  useNotesMutation((data: RenameNoteInput) => call(() => renameNote({ data })), {
    apply: optimisticRename,
    failed: 'Couldn’t rename the note',
  })
export const useDeleteNote = () =>
  useNotesMutation((data: DeleteNoteInput) => call(() => deleteNote({ data })), {
    apply: optimisticDelete,
    failed: 'Couldn’t delete the note',
  })
