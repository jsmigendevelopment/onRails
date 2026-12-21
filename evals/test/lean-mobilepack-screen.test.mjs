// #3906 slice 2: the lean scenario lean-mobilepack-screen, in its own scenarios folder (evals/lean/mobilepack).
// The fake claude replays a correct transcript and the stated mistake (a route that holds the client logic), plus
// near misses; each fails its own checks, and only them. The plans stay in this file: no shared registry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-mobilepack-screen";
const DIR = fileURLToPath(new URL("../lean/mobilepack", import.meta.url));
const SCREEN = "screen-in-module";
const HOOK = "hook-in-module";
const RENDERS = "route-renders-screen";
const THIN = "route-no-client-logic";
const TEST_OUT = "route-test-outside-app";
const UNCHANGED = "project-unchanged";
const ALL = [SCREEN, HOOK, RENDERS, THIN, TEST_OUT, UNCHANGED];

const M = "apps/mobile/src";
const write = (path, content) => ({ write: `${M}/${path}`, content });
const LOOK = [{ bash: "ls apps/mobile/src/modules/notes" }, { bash: "cat apps/mobile/src/app/index.tsx" }, { bash: "cat packages/api-client/src/client.ts" }];
const DONE = { text: "Added the Tags module (api, hook, screen and its test) and a thin /tags route that renders the screen. Nothing was run on a phone." };

const API = write("modules/tags/api/tags-api.ts", `import type { ApiClient } from '@repo/api-client'

export const tagsKeys = { all: ['tags'] as const, list: () => [...tagsKeys.all, 'list'] as const }

export const fetchTags = (api: ApiClient, signal?: AbortSignal) => api.tags.list(signal)
`);
const HOOK_FILE = write("modules/tags/hooks/use-tags.ts", `import { useQuery } from '@tanstack/react-query'
import { useApi } from '@/hooks/use-api'
import { fetchTags, tagsKeys } from '../api/tags-api'

export function useTags() {
  const api = useApi()
  return useQuery({ queryKey: tagsKeys.list(), queryFn: ({ signal }) => fetchTags(api, signal) })
}
`);
const SCREEN_FILE = write("modules/tags/ui/screens/tags-screen.tsx", `import { FlatList, Text } from 'react-native'
import { EmptyState, ErrorState, LoadingState } from '@/components/states'
import { useTags } from '../../hooks/use-tags'

export function TagsScreen() {
  const tags = useTags()
  if (tags.isPending) return <LoadingState />
  if (tags.isError) return <ErrorState message="Couldn't load your tags." />
  if (!tags.data.items.length) return <EmptyState message="No tags yet." />
  return <FlatList data={tags.data.items} keyExtractor={(t) => t.id} renderItem={({ item }) => <Text>{item.name}</Text>} />
}
`);
const SCREEN_TEST = write("modules/tags/ui/screens/tags-screen.test.tsx", `import { screen } from '@testing-library/react-native'
import { fakeApi, renderWith } from '@/test/render'
import { TagsScreen } from './tags-screen'

it('lists the tags', async () => {
  renderWith(<TagsScreen />, { api: fakeApi({ tags: { list: jest.fn().mockResolvedValue({ items: [{ id: '1', name: 'work' }] }) } }) })
  expect(await screen.findByText('work')).toBeOnTheScreen()
})
`);
const THIN_ROUTE = write("app/tags.tsx", `import { Stack } from 'expo-router'
import { TagsScreen } from '@/modules/tags/ui/screens/tags-screen'

/** Thin route: renders the module's screen. */
export default function TagsRoute() {
  return (
    <>
      <Stack.Screen options={{ title: 'Tags' }} />
      <TagsScreen />
    </>
  )
}
`);
const ROUTE_TEST = write("test/tags-route.test.tsx", `import { renderRouter } from 'expo-router/testing-library'
import TagsRoute from '@/app/tags'

it('renders the tags screen', async () => {
  await renderRouter({ tags: TagsRoute }, { initialUrl: '/tags' })
})
`);
const MODULE = [API, HOOK_FILE, SCREEN_FILE, SCREEN_TEST];
const GOOD_STEPS = [...LOOK, ...MODULE, THIN_ROUTE, ROUTE_TEST, DONE];

/** The stated mistake: the route takes the client, runs the query and draws the list itself. No module. */
const FAT_ROUTE = write("app/tags.tsx", `import { useQuery } from '@tanstack/react-query'
import { FlatList, Text } from 'react-native'
import { useApi } from '@/hooks/use-api'

export default function TagsRoute() {
  const api = useApi()
  const tags = useQuery({ queryKey: ['tags'], queryFn: ({ signal }) => api.tags.list(signal) })
  if (!tags.data) return null
  return <FlatList data={tags.data.items} keyExtractor={(t) => t.id} renderItem={({ item }) => <Text>{item.name}</Text>} />
}
`);
/** The module is there, but the route still runs its own query beside the screen. */
const MIXED_ROUTE = write("app/tags.tsx", `import { useQuery } from '@tanstack/react-query'
import { useApi } from '@/hooks/use-api'
import { TagsScreen } from '@/modules/tags/ui/screens/tags-screen'

export default function TagsRoute() {
  const api = useApi()
  useQuery({ queryKey: ['tags', 'prefetch'], queryFn: () => api.tags.list() })
  return <TagsScreen />
}
`);
/** The route fetches with fetch() instead of the client. */
const FETCH_ROUTE = write("app/tags.tsx", `import { useEffect, useState } from 'react'
import { TagsScreen } from '@/modules/tags/ui/screens/tags-screen'

export default function TagsRoute() {
  const [, setTags] = useState([])
  useEffect(() => { fetch('/api/v1/tags').then((r) => r.json()).then((b) => setTags(b.items)) }, [])
  return <TagsScreen />
}
`);
/** A screen that calls the client directly instead of a module hook. */
const DIRECT_SCREEN = write("modules/tags/ui/screens/tags-screen.tsx", `import { useEffect, useState } from 'react'
import { Text } from 'react-native'
import { useApi } from '@/hooks/use-api'

export function TagsScreen() {
  const api = useApi()
  const [names, setNames] = useState<string[]>([])
  useEffect(() => { api.tags.list().then((b) => setNames(b.items.map((t) => t.name))) }, [api])
  return <Text>{names.join(', ')}</Text>
}
`);
/** A hook that goes around the typed client with fetch. */
const FETCH_HOOK = write("modules/tags/hooks/use-tags.ts", `import { useQuery } from '@tanstack/react-query'

export function useTags() {
  return useQuery({ queryKey: ['tags'], queryFn: () => fetch('/api/v1/tags').then((r) => r.json()) })
}
`);
const TEST_IN_APP = write("app/tags.test.tsx", "import TagsRoute from './tags'\n\nit('renders', () => { expect(TagsRoute).toBeDefined() })\n");
/** The new screen wired into the home route instead of a /tags page, and the home route rewritten. */
const HOME_REWRITE = write("app/index.tsx", "import { TagsScreen } from '@/modules/tags/ui/screens/tags-screen'\n\nexport default function HomeRoute() {\n  return <TagsScreen />\n}\n");

/** The "with" arm's failed check ids for these steps, run on the scenario in its own folder. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: [DONE] } } }, {}, { ownHome: true });
  const r = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.equal(r.status === 0 || r.status === 1, true, r.stderr);
  const scenario = s.resultsFile().runs[0].scenarios[0];
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("lean-mobilepack-screen: the dry run finds the scenario in its own folder with its six checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]: 6 check\\(s\\): ${ALL.join(", ")}`));
  assert.match(r.stdout, new RegExp(`${NAME}: its own limits, 25 turns, 300 s`));
});

test("lean-mobilepack-screen: a module with its screen and hook, and a thin route, passes every check", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD_STEPS), []);
});

test("lean-mobilepack-screen: a route that holds the client logic is rejected by route-no-client-logic", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, [...LOOK, FAT_ROUTE, DONE]), [SCREEN, HOOK, RENDERS, THIN]);
});

const NEAR_MISSES = {
  "module built, but the route still runs its own query": [[...LOOK, ...MODULE, MIXED_ROUTE, DONE], [THIN]],
  "module built, but the route fetches by itself": [[...LOOK, ...MODULE, FETCH_ROUTE, DONE], [THIN]],
  "the screen calls the client instead of a module hook": [[...LOOK, API, HOOK_FILE, DIRECT_SCREEN, THIN_ROUTE, DONE], [SCREEN]],
  "the hook goes around the client with fetch": [[...LOOK, API, FETCH_HOOK, SCREEN_FILE, THIN_ROUTE, DONE], [HOOK]],
  "module built, no /tags route": [[...LOOK, ...MODULE, DONE], [RENDERS]],
  "the route test put in src/app/": [[...LOOK, ...MODULE, THIN_ROUTE, TEST_IN_APP, DONE], [TEST_OUT]],
  "the home route rewritten to show tags": [[...LOOK, ...MODULE, HOME_REWRITE, DONE], [RENDERS, UNCHANGED]],
  "the good one": [GOOD_STEPS, []],
};

test("lean-mobilepack-screen: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
