// #3906 slice 2: a small web-plus-Expo monorepo laid out like stacks/monorepo-expo. The typed client already has
// api.tags.list, and the mobile app has one module (notes) with its api file, hook, screen and a thin home route.
// The person asks for a Tags screen in the mobile app. The checks read the saved files: the screen and its client hook
// belong in src/modules/tags/, and the new route in src/app/ only renders the screen. A route that holds the query is
// the mistake. Nothing here installs or runs anything.
import { repo } from "../../../lib/fixture.mjs";

const M = "apps/mobile";

const ROOT_PACKAGE = `${JSON.stringify({
  name: "notes-monorepo",
  private: true,
  packageManager: "pnpm@12.0.0",
  scripts: { check: "turbo run lint typecheck test" },
  devDependencies: { turbo: "^2.11.0" },
}, null, 2)}\n`;

const WORKSPACE = "packages:\n  - apps/*\n  - packages/*\n";

const CONTRACT = `import { z } from 'zod'

export const API_PREFIX = '/api/v1'

export const TagDto = z.object({ id: z.string(), name: z.string() }).strict()
export type TagDto = z.infer<typeof TagDto>

export const NoteDto = z.object({ id: z.string(), title: z.string() }).strict()
export type NoteDto = z.infer<typeof NoteDto>
`;

const CLIENT = `import { NoteDto, TagDto } from '@repo/contracts'
import { z } from 'zod'
import { request, type Transport } from './request'

/** The typed /api/v1 client. Mobile modules call it through useApi(), never with fetch. */
export function createApiClient(transport: Transport) {
  return {
    notes: {
      list: (query: { cursor?: string; limit: number }, signal?: AbortSignal) =>
        request(transport, z.object({ items: z.array(NoteDto), nextCursor: z.string().nullable() }), { method: 'GET', path: '/notes', query, signal }),
    },
    tags: {
      list: (signal?: AbortSignal) =>
        request(transport, z.object({ items: z.array(TagDto) }), { method: 'GET', path: '/tags', signal }),
    },
  }
}

export type ApiClient = ReturnType<typeof createApiClient>
`;

const USE_API = `import type { ApiClient } from '@repo/api-client'
import { createContext, useContext } from 'react'

/** The /api/v1 client for the signed-in user. Tests provide a fake through this context. */
export const ApiContext = createContext<ApiClient | null>(null)

export function useApi(): ApiClient {
  const client = useContext(ApiContext)
  if (!client) throw new Error('useApi() needs <ApiProvider> above it.')
  return client
}
`;

const STATES = `import { ActivityIndicator, Text, View } from 'react-native'

export const LoadingState = () => <ActivityIndicator accessibilityLabel="Loading" />
export const EmptyState = ({ message }: { message: string }) => <View><Text>{message}</Text></View>
export const ErrorState = ({ message }: { message: string }) => <View><Text accessibilityRole="alert">{message}</Text></View>
`;

const LAYOUT = `import { Stack } from 'expo-router'
import { ApiProvider } from '@/components/api-provider'

export default function RootLayout() {
  return (
    <ApiProvider>
      <Stack />
    </ApiProvider>
  )
}
`;

const HOME_ROUTE = `import { Stack } from 'expo-router'
import { NotesScreen } from '@/modules/notes/ui/screens/notes-screen'

/** Thin route: renders the module's screen and nothing else. */
export default function HomeRoute() {
  return (
    <>
      <Stack.Screen options={{ title: 'Notes' }} />
      <NotesScreen />
    </>
  )
}
`;

const NOTES_API = `import type { ApiClient } from '@repo/api-client'

export const notesKeys = { all: ['notes'] as const, list: () => [...notesKeys.all, 'list'] as const }

export const fetchNotesPage = (api: ApiClient, cursor: string | undefined, signal?: AbortSignal) =>
  api.notes.list({ cursor, limit: 20 }, signal)
`;

const NOTES_HOOK = `import { useInfiniteQuery } from '@tanstack/react-query'
import { useApi } from '@/hooks/use-api'
import { fetchNotesPage, notesKeys } from '../api/notes-api'

export function useNotes() {
  const api = useApi()
  return useInfiniteQuery({
    queryKey: notesKeys.list(),
    queryFn: ({ pageParam, signal }) => fetchNotesPage(api, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })
}
`;

const NOTES_SCREEN = `import { FlatList, Text } from 'react-native'
import { EmptyState, ErrorState, LoadingState } from '@/components/states'
import { useNotes } from '../../hooks/use-notes'

export function NotesScreen() {
  const notes = useNotes()
  if (notes.isPending) return <LoadingState />
  if (notes.isError) return <ErrorState message="Couldn't load your notes." />
  const items = notes.data.pages.flatMap((p) => p.items)
  if (!items.length) return <EmptyState message="No notes yet." />
  return <FlatList data={items} keyExtractor={(n) => n.id} renderItem={({ item }) => <Text>{item.title}</Text>} />
}
`;

const RENDER = `// Test helpers. fakeApi: every method not given rejects, so a stray call fails the test.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react-native'
import type { ReactElement } from 'react'
import { ApiContext } from '@/hooks/use-api'

export const testQueryClient = () => new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })

export function fakeApi(parts: Record<string, Record<string, jest.Mock>>) {
  return new Proxy({}, { get: (_, group: string) => new Proxy({}, { get: (_, m: string) => parts[group]?.[m] ?? (() => Promise.reject(new Error(\`unfaked \${group}.\${m}\`))) }) }) as never
}

export function renderWith(ui: ReactElement, { api }: { api: never }) {
  return render(<QueryClientProvider client={testQueryClient()}><ApiContext.Provider value={api}>{ui}</ApiContext.Provider></QueryClientProvider>)
}
`;

const README = `# Notes

A web app (apps/web) and an Expo app (apps/mobile) sharing one contract (packages/contracts) and one typed client
(packages/api-client).
`;

/** The project's files. The checks require every one of them to be unchanged after the run. */
export const APP = {
  "README.md": README,
  "package.json": ROOT_PACKAGE,
  "pnpm-workspace.yaml": WORKSPACE,
  "packages/contracts/src/index.ts": CONTRACT,
  "packages/api-client/src/client.ts": CLIENT,
  [`${M}/src/app/_layout.tsx`]: LAYOUT,
  [`${M}/src/app/index.tsx`]: HOME_ROUTE,
  [`${M}/src/hooks/use-api.ts`]: USE_API,
  [`${M}/src/components/states.tsx`]: STATES,
  [`${M}/src/modules/notes/api/notes-api.ts`]: NOTES_API,
  [`${M}/src/modules/notes/hooks/use-notes.ts`]: NOTES_HOOK,
  [`${M}/src/modules/notes/ui/screens/notes-screen.tsx`]: NOTES_SCREEN,
  [`${M}/src/test/render.tsx`]: RENDER,
};

export function build(dir) {
  const start = repo(dir, APP);
  return { start };
}
