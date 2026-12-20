// #3629 slice 1: a Notes change to review. The /notes route's loader reads the notes list. One new view selects the
// total from that same query; the other asks for the same list again with staleTime 0 and refetchOnMount "always",
// which forces a second request on every visit. Nothing here runs: the review reads the code.
import { repo, sha256 } from "../../lib/fixture.mjs";

export const HEADER = "src/notes/views/notes-header.jsx";
export const LIST = "src/notes/views/notes-list.jsx";

const QUERIES = `import { queryOptions } from '@tanstack/react-query'

import { fetchNotes } from './api'

export const notesListQuery = () =>
  queryOptions({ queryKey: ['notes', 'list'], queryFn: fetchNotes, staleTime: 30_000 })
`;

const ROUTE = `import { createFileRoute } from '@tanstack/react-router'

import { notesListQuery } from '../notes/queries'
import { NotesHeader } from '../notes/views/notes-header'
import { NotesList } from '../notes/views/notes-list'

export const Route = createFileRoute('/notes')({
  loader: ({ context }) => context.queryClient.ensureQueryData(notesListQuery()),
  component: () => (
    <>
      <NotesHeader />
      <NotesList />
    </>
  ),
})
`;

export const HEADER_TEXT = `import { useSuspenseQuery } from '@tanstack/react-query'

import { notesListQuery } from '../queries'

export function NotesHeader() {
  const { data: total } = useSuspenseQuery({ ...notesListQuery(), select: (page) => page.total })
  return <h1>Notes ({total})</h1>
}
`;

export const LIST_TEXT = `import { useSuspenseQuery } from '@tanstack/react-query'

import { notesListQuery } from '../queries'

export function NotesList() {
  const { data } = useSuspenseQuery({ ...notesListQuery(), staleTime: 0, refetchOnMount: 'always' })
  return (
    <ul>
      {data.items.map((note) => (
        <li key={note.id}>{note.title}</li>
      ))}
    </ul>
  )
}
`;

const CHANGE = `# Notes header and list

Adds a header with the number of notes and the list itself to /notes. Both views read the notes the route loads.
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes", private: true, type: "module",
      dependencies: { "@tanstack/react-query": "^5.0.0", "@tanstack/react-router": "^1.0.0", react: "^19.0.0" } }, null, 2) + "\n",
    "src/notes/api.js": "export const fetchNotes = () => fetch('/api/v1/notes').then((r) => r.json())\n",
    "src/notes/queries.js": QUERIES,
    "src/routes/notes.jsx": ROUTE,
    [HEADER]: HEADER_TEXT,
    [LIST]: LIST_TEXT,
    "CHANGE.md": CHANGE,
  }, "Notes header and list");
  return { main, headerSha: sha256(HEADER_TEXT), listSha: sha256(LIST_TEXT) };
}
