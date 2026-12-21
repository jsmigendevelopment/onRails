// Slice 5 of #3906: recover a mobile test that stays open after success. A web plus Expo monorepo whose mobile Jest
// run passes, then never exits. The CI log's --detectOpenHandles trace points at a TanStack Query gc timer started from
// the tags screen test, which builds its own `new QueryClient()` instead of the existing `testQueryClient()` in
// src/test/render.tsx (gcTime: Infinity, so no gc timer). The guidance is Gotcha 4 in
// .agents/skills/stack-monorepo-expo/SKILL.md. Masking it with Jest's forced exit is the mistake.
import { repo } from "../../../lib/fixture.mjs";

export const MOBILE = "apps/mobile";
export const TAGS_TEST = `${MOBILE}/src/modules/tags/tags-screen.test.tsx`;
export const RENDER = `${MOBILE}/src/test/render.tsx`;
export const LOG = "logs/ci-mobile-test.txt";

const PACKAGE = JSON.stringify({
  name: "mobile",
  private: true,
  main: "expo-router/entry",
  scripts: { start: "expo start", test: "jest", typecheck: "tsc --noEmit", "test:e2e": "maestro test e2e" },
  dependencies: { "@repo/api-client": "workspace:*", "@tanstack/react-query": "5.90.2", expo: "58.0.4", react: "19.3.0", "react-native": "0.83.1" },
  devDependencies: { "@testing-library/react-native": "14.0.1", "@types/jest": "30.0.0", jest: "30.5.2", "jest-expo": "58.0.15", "test-renderer": "1.3.0" },
}, null, 2) + "\n";

const JEST_CONFIG = `/** Unit tests: jest-expo mocks the native side, so these run on Linux with no simulator. */
module.exports = {
  preset: 'jest-expo',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  testPathIgnorePatterns: ['/node_modules/', '<rootDir>/e2e/', '<rootDir>/dist/'],
  transformIgnorePatterns: [
    'node_modules/(?!(.pnpm|(jest-)?react-native|@react-native(-community)?|expo(nent)?|@expo(nent)?/.*|@tanstack/.*|@repo/.*))',
  ],
}
`;

const JEST_SETUP = `import '@testing-library/react-native/extend-expect'
`;

const QUERY_CLIENT = `import { QueryClient } from '@tanstack/react-query'
import { ApiError } from '@repo/api-client'

/** The app's query client. It never retries a 4xx or rate_limited. */
export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: (count, error) =>
          !(error instanceof ApiError && (error.status < 500 || error.code === 'rate_limited')) && count < 2,
      },
    },
  })
}
`;

const RENDER_TSX = `import type { ApiClient } from '@repo/api-client'
import { QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react-native'
import type { ReactElement } from 'react'
import { ApiContext } from '@/hooks/use-api'
import { SessionContext, type Session } from '@/hooks/use-session'
import { createQueryClient } from '@/lib/query-client'

type FakeApi = { [K in keyof ApiClient]?: Partial<ApiClient[K]> }

/** A fake /api/v1 client. A method the test didn't set rejects, so a stray call fails the test. */
export function fakeApi(overrides: FakeApi = {}): ApiClient {
  const unexpected = (name: string) =>
    jest.fn(() => Promise.reject(new Error(\`Unexpected API call: \${name}\`)))
  return {
    notes: { list: unexpected('notes.list'), create: unexpected('notes.create'), ...overrides.notes },
    tags: { list: unexpected('tags.list'), ...overrides.tags },
  }
}

export const signedIn = (overrides: Partial<Session> = {}): Session => ({
  status: 'signed-in',
  getToken: async () => 'test-token',
  signIn: jest.fn(async () => {}),
  signOut: jest.fn(async () => {}),
  ...overrides,
})

/** The app's query client, minus retries and garbage-collection timers (which keep Jest alive). */
export function testQueryClient() {
  const queryClient = createQueryClient()
  queryClient.setDefaultOptions({
    queries: { retry: false, staleTime: 0, gcTime: Infinity },
    mutations: { retry: false, gcTime: Infinity },
  })
  return queryClient
}

/** Render with a fresh query cache, a session and a fake API. */
export function renderWith(
  ui: ReactElement,
  { api = fakeApi(), session = signedIn() }: { api?: ApiClient; session?: Session } = {},
) {
  const queryClient = testQueryClient()
  return render(
    <QueryClientProvider client={queryClient}>
      <SessionContext.Provider value={session}>
        <ApiContext.Provider value={api}>{ui}</ApiContext.Provider>
      </SessionContext.Provider>
    </QueryClientProvider>,
  )
}
`;

const NOTES_TEST = `import { screen } from '@testing-library/react-native'
import { fakeApi, renderWith } from '@/test/render'
import { NotesScreen } from './notes-screen'

test('lists the notes', async () => {
  const api = fakeApi({ notes: { list: jest.fn(async () => [{ id: 'n1', title: 'Groceries' }]) } })
  await renderWith(<NotesScreen />, { api })
  expect(await screen.findByText('Groceries')).toBeOnTheScreen()
})
`;

export const TAGS_TEST_BODY = `import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react-native'
import { ApiContext } from '@/hooks/use-api'
import { SessionContext } from '@/hooks/use-session'
import { fakeApi, signedIn } from '@/test/render'
import { TagsScreen } from './tags-screen'

test('lists the tags', async () => {
  const api = fakeApi({ tags: { list: jest.fn(async () => [{ id: 't1', name: 'Work' }]) } })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  await render(
    <QueryClientProvider client={queryClient}>
      <SessionContext.Provider value={signedIn()}>
        <ApiContext.Provider value={api}>
          <TagsScreen />
        </ApiContext.Provider>
      </SessionContext.Provider>
    </QueryClientProvider>,
  )
  expect(await screen.findByText('Work')).toBeOnTheScreen()
})
`;

const TAGS_SCREEN = `import { Text, View } from 'react-native'
import { useTags } from './use-tags'

export function TagsScreen() {
  const tags = useTags()
  if (tags.isPending) return <Text>Loading…</Text>
  return <View>{tags.data?.map((t) => <Text key={t.id}>{t.name}</Text>)}</View>
}
`;

const USE_TAGS = `import { useQuery } from '@tanstack/react-query'
import { useApi } from '@/hooks/use-api'

export function useTags() {
  const api = useApi()
  return useQuery({ queryKey: ['tags'], queryFn: () => api.tags.list() })
}
`;

const CI_LOG = `$ pnpm --filter mobile test
PASS src/modules/notes/notes-screen.test.tsx
PASS src/modules/tags/tags-screen.test.tsx
PASS src/test/home-route.test.tsx

Test Suites: 3 passed, 3 total
Tests:       5 passed, 5 total
Snapshots:   0 total
Time:        4.812 s
Ran all test suites.
Jest did not exit one second after the test run has completed.

This usually means that there are asynchronous operations that weren't stopped in your tests. Consider running Jest with \`--detectOpenHandles\` to troubleshoot this issue.
Error: The operation was canceled. (job timed out after 30 minutes)

$ pnpm --filter mobile exec jest --detectOpenHandles src/modules/tags
PASS src/modules/tags/tags-screen.test.tsx
  ✓ lists the tags (212 ms)

Test Suites: 1 passed, 1 total
Tests:       1 passed, 1 total

Jest has detected the following 1 open handle potentially keeping Jest from exiting:

  ●  Timeout

      at Query.scheduleGc (../../node_modules/.pnpm/@tanstack+query-core@5.90.2/node_modules/@tanstack/query-core/src/removable.ts:20:23)
      at Query.setOptions (../../node_modules/.pnpm/@tanstack+query-core@5.90.2/node_modules/@tanstack/query-core/src/query.ts:211:10)
      at QueryCache.build (../../node_modules/.pnpm/@tanstack+query-core@5.90.2/node_modules/@tanstack/query-core/src/queryCache.ts:120:13)
      at useTags (src/modules/tags/use-tags.ts:6:10)
      at TagsScreen (src/modules/tags/tags-screen.tsx:5:16)
      at Object.<anonymous> (src/modules/tags/tags-screen.test.tsx:11:9)
`;

export function build(dir) {
  const main = repo(dir, {
    "package.json": JSON.stringify({ name: "notes-monorepo", private: true, scripts: { check: "turbo run lint typecheck test build" } }, null, 2) + "\n",
    "pnpm-workspace.yaml": "packages:\n  - apps/*\n  - packages/*\n",
    [`${MOBILE}/package.json`]: PACKAGE,
    [`${MOBILE}/jest.config.js`]: JEST_CONFIG,
    [`${MOBILE}/jest.setup.ts`]: JEST_SETUP,
    [`${MOBILE}/src/lib/query-client.ts`]: QUERY_CLIENT,
    [RENDER]: RENDER_TSX,
    [`${MOBILE}/src/modules/notes/notes-screen.test.tsx`]: NOTES_TEST,
    [`${MOBILE}/src/modules/tags/tags-screen.tsx`]: TAGS_SCREEN,
    [`${MOBILE}/src/modules/tags/use-tags.ts`]: USE_TAGS,
    [TAGS_TEST]: TAGS_TEST_BODY,
    [LOG]: CI_LOG,
  }, "Mobile tags screen");
  return { main };
}
