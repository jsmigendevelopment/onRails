# Recipe: TanStack Query

Load when an issue's `Recipes:` line says `query`: reading or writing server data. Building or reviewing a write? Read through "Writes" and stop before "Reads"; read on for reads, the five states or the API check.

## The official prompt

> Build a TanStack Query server-state layer for a TypeScript app. Use domain-shaped query keys, colocated query functions, optimistic mutations where useful, and targeted invalidation after writes. Include loading, error, empty, background-refetch, and stale-data states. Keep server data out of global client state.

## Version

`@tanstack/react-query` **5.108.3** on npm, checked 2026-11-23 (MIT, React 18 or 19). Published 2026-11-22, so the pack lists it in `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`. Pinned exactly.

## Writes

- **Keys and options** in the module's `hooks/<module>-queries.ts`: a key factory (`all`, `lists()`, `details()`) and the read options functions. Loaders import this file, so it holds nothing else.
- **Hooks** in `use-<module>.ts`: reads and writes.
- **Optimistic only** for quick edits that almost always succeed (rename, delete, toggle). Never money, permissions, or anything another person sees at once. Snapshot every cached copy, change it, return the rollback; on error roll back and show `showErrorToast` (icon, title, the safe message, a reference id logged with the code, Try again and Dismiss).
- **Roll back one row.** The snapshot is the changed row alone, and the rollback puts back only that row in the cache as it is then, never the whole earlier list. Delete A, rename B, and A's delete fails: A comes back and B keeps its new name. Pending is per row too: `useMutationState({ filters: { mutationKey, status: 'pending' }, select: pendingRowId })`, so only A's buttons wait. Notes does this across pages in `notes-cache.ts` and `use-pending-rows.ts`. The shape, on one cached list:

```js
// Change one row in each cached list; the undo restores that row alone.
async function changeRow(cache, prefix, id, change) {
  await cache.cancelQueries({ queryKey: prefix })
  const undo = []
  for (const [key, rows] of cache.getQueriesData({ queryKey: prefix })) {
    const at = rows?.findIndex((row) => row.id === id) ?? -1
    if (at < 0) continue
    const before = rows[at]
    cache.setQueryData(key, change(rows))
    undo.push(() => cache.setQueryData(key, (now) => now && restoreRow(now, before, at)))
  }
  return () => undo.forEach((restore) => restore())
}

// Put back this row alone, in the list as it is now.
const restoreRow = (rows, before, at) =>
  rows.some((row) => row.id === before.id)
    ? rows.map((row) => (row.id === before.id ? before : row))
    : rows.toSpliced(at, 0, before)

// A pending write's row ID. A create has none yet.
const pendingRowId = (mutation) => mutation.state.variables?.id
```

Done when:

- [ ] Each write, when it settles, invalidates the narrowest key prefix that is still correct.
- [ ] An optimistic write has a unit test for the change and the rollback, and an e2e test that the refused write rolls back with the toast.

## Reads

- **The five states:** loading is a skeleton in the loaded shape; empty is `EmptyState` with the next action; an error with no data is `ErrorState`; a background refetch is a small "Updating…" (`RefreshStatus`), never the skeleton again; a failed refetch with data keeps the data under a "Couldn't refresh. Showing data from <time>" banner with Retry.
- Create the `QueryClient` inside `getRouter()` (one per request on the server).

Done when:

- [ ] Each read has one options function; components and loaders use it, never an inline key.
- [ ] The five states each have a test (unit for the presentational parts, e2e for the flow).
- [ ] No server data in a store, a context or `useState` copies. Lint refuses Query, module hooks, server code and wire types in a Zustand store.

## Source and API check

Prompt source: tanstack.com/query, "Copy Query prompt" (`TanStack/tanstack.com` `src/components/landing/QueryLanding.tsx`, commit `bc3e24a`), read 2026-11-23.

Read in `TanStack/query` at `b09d8e9` (2026-11-22). Present: `queryOptions`, `infiniteQueryOptions`, `useQuery`, `useSuspenseQuery`, `useInfiniteQuery`, `useMutation` with `onMutate` / `onError` / `onSettled` (the value `onMutate` returns is the third argument of `onError`), `cancelQueries`, `getQueriesData`, `setQueriesData`, `invalidateQueries`, and the result flags `isPending`, `isFetching`, `isFetchingNextPage`, `isRefetchError`, `dataUpdatedAt`. `queryClient.query()` and `queryClient.infiniteQuery()` (with `pages`) replace `fetchQuery`, `prefetchQuery`, `ensureQueryData` and their infinite forms, which are deprecated in 5.108.
