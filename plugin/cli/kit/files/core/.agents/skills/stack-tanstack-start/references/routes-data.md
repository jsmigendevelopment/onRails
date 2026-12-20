# Routes, search params and server data

Loaded from `stack-tanstack-start` for route, query or server data work; its Code rules and checks and Change it safely still apply. The notes module is the worked example. Recipes: `tanstack/README.md`; `tanstack/start.md`, `tanstack/router.md` and `tanstack/query.md` when a rule here is unclear; note forms follow `tanstack/form.md`. No data grid yet.

## URL state

Choosing how a list filter, order, tab, page count or route id lives in the URL: read this section and stop. Read [Server data](#server-data) only for SSR mode, streaming, loading, code splitting, query keys, optimistic writes or background states.

- **State in the URL.** Filters, order, tabs and page counts are search params. `validateSearch: parseNotesSearch` fills defaults and falls back on bad values, so a bad link opens instead of failing; `stripSearchParams` keeps defaults out of the URL. Write route parsers (search and params) as small plain functions in the module's `search.ts`, typed with `SearchSchemaInput` so links may leave fields out. No schema library there: routes ship in the entry chunk (Zod, even `zod/mini`, was about 10 KB gzip). The server still checks every input with the module's Zod schemas; a unit test keeps the two in step. Read with `useSearch({ from })`, write with `navigate({ search: (prev) => ... })` or `<Link search>`, and put what the loader needs in `loaderDeps`.
- **Typed params.** A dynamic route parses its params with a plain function (`params.parse`, such as `parseNoteParams`). Unlike search, no fallback: return `false` for a shape that can't match (`/notes/not-a-uuid` gets the app's 404). A valid id that finds nothing: `throw notFound()` from the loader, and give the route a designed `notFoundComponent`. Both answer 404.

## Server data

- **SSR mode per route.** Every route renders fully on the server (`ssr: true`, the default; don't write it). `ssr: 'data-only'` when the loader's data should come with the HTML but the component can't render on the server (it measures the DOM, a chart sized by its container). `ssr: false` only when the loader or component needs the browser (`localStorage`, `window`, `canvas`); the page then has no server HTML for search engines or a fast first paint. Children can only be more restrictive. The server renders the pending component in place of a non-SSR route, so give it one. Lint asks for the reason:
  ```tsx
  export const Route = createFileRoute('/board')({
    // ssr: the canvas editor reads window and devicePixelRatio when it renders.
    ssr: false,
    pendingComponent: BoardSkeleton,
    component: BoardView,
  })
  ```
- **Streaming.** Await only what the page needs first. Start the rest in the loader unawaited (`void queryClient.infiniteQuery(opts).catch(() => undefined)`) and read it with a suspense query inside `<Suspense fallback={<ShapedSkeleton />}>` and an error boundary; the server sends that part when it resolves. Example: "More notes" on `notes_.$noteId.tsx`, `recent-notes-section.tsx`.
- **Loading.** `src/router.tsx` sets `defaultPendingComponent: PageSkeleton`, `defaultPendingMs: 300` and `defaultPendingMinMs: 500`: a navigation under 300 ms shows nothing, a slower one shows the skeleton for at least 500 ms, so it never flashes. Skeletons take the loaded layout's shape.
- **Code splitting is automatic.** Start always runs the router's code splitter (start-plugin-core strips `autoCodeSplitting`; nothing to turn on). Each route's `component`, `errorComponent` and `notFoundComponent` is its own chunk; `loader`, `validateSearch` and `params` stay in the entry with the route tree, so keep their imports small. See the build (`routes-*.js`, `notes-*.js`, `notes_._noteId-*.js`) and `pnpm check:budgets` (each page's `route JS`).
- **Query keys and options** live in the module's `hooks/<module>-queries.ts` (keys and options only: loaders import it); the hooks components use live in `use-<module>.ts`. Invalidate by prefix after a write.
- **Optimistic writes** only for quick edits that almost always succeed (rename, delete, toggle), never money, permissions or anything another person sees at once. `onMutate` cancels the module's queries, changes that one row in every cached copy and returns its rollback, which puts back only that row in the cache as it is then: delete A, rename B, A fails, and A returns while B keeps its new name. Pending is per row (`usePendingRows(notesKeys.all)` reads each pending write's row ID), so only that row's buttons wait; `onError` rolls back and calls `showErrorToast(title, error, retry)` (icon, title, safe message, a reference id logged with the code, Try again and Dismiss); `onSettled` invalidates. The toaster is lazy. Example: `notes-cache.ts`.
- **Background states.** Data on screen never goes back to the skeleton. `RefreshStatus` shows "Updating…" while `isFetching && !isPending` (not for the next page). A failed refetch with data (`isRefetchError`) keeps the data with "Couldn't refresh. Showing data from <time>" and Retry. The full error state is only for an error with no data.
