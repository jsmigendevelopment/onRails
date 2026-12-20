# App conventions checklist

Load this from `pr-review` step 6 when the diff includes app code; step 6's Issue link line stays in `SKILL.md` for every pull request. Check each line against the guide for the stack in `docs/stack.md`'s Backend row: `guide/app-conventions.md` in the kit, or `guide/app-conventions-go.md` for a Go backend; rule numbers match. One line each. Findings go under `conventions`; the must-fix categories in `SKILL.md`'s Verdict section decide whether one blocks.

**Where to stop.** A view gains or changes a loading state (a loader prefetch, a skeleton, an empty or error state)? Read [Errors, loading and UI layers](#errors-loading-and-ui-layers), then stop, unless the diff changes other app code too. Other app code: also read each section it touches, [Components and state](#components-and-state) for a shared piece, state, a form, a table, props or a re-export, and [APIs, data and operations](#apis-data-and-operations) for routes, OpenAPI, money, time, the database, logging, events, env, text or access. Not sure? Read every section.

## Components and state

- [ ] **Rule of three:** no third copy of a UI piece that should now be shared, and no shared component extracted before then.
- [ ] **State:** local state by default, shareable or refresh-safe state in typed search params, Zustand only for complex shared client state, no server data in a store, forms in TanStack Form, tables in TanStack Table, no props through more than two levels.
- [ ] **No barrels:** no new file that only re-exports others, outside a published library. Rule 4 in `guide/app-conventions.md`, also for a Go project's web app.

## Errors, loading and UI layers

- [ ] **Errors:** the one typed error with a listed code, a specific message per expected error, a reference ID for the rest, nothing swallowed or re-thrown as generic. Rule 5 in `guide/app-conventions.md` or `guide/app-conventions-go.md`.
- [ ] **Loading:** data prefetched in the route loader, no query waterfall, empty, loading and error states for every dynamic area.
- [ ] **Error, empty and skeleton:** error state: icon, title, the code's message, a next action, the reference ID; empty state: icon or illustration, a sentence, the primary action; skeleton matches the real layout with no shift; all on the design tokens. A bare "Error", a raw `error.message` or a plain grey box is a must fix.
- [ ] **UI layers:** the route prefetches, the view doesn't fetch, each section wraps `Suspense` around an error boundary, components are presentational. A view may subscribe to the loader's query through a module hook or a `select` of the fields it renders; a `queryFn`, `fetchQuery`, server import, polling or forced refetch in a view is a must fix (`local/view-reads`, rule 7).

## APIs, data and operations

- [ ] **API versions:** public routes under `/api/v1`; a breaking change adds a new version, leaving the old unchanged with `Deprecation` and `Sunset` headers. Rule 8 in `guide/app-conventions.md` or `guide/app-conventions-go.md`.
- [ ] **OpenAPI:** every new or changed public route or webhook is in the generated document, from the schemas that check the requests; calls only the app's own web code makes stay out. Rule 15 in `guide/app-conventions.md` or `guide/app-conventions-go.md`.
- [ ] **Money:** the `Money` type in integer minor units with its currency, no float math, the stated rounding, remainders allocated, formatting only at the edge, tests for rounding and splitting. Rule 10 in `guide/app-conventions.md` or `guide/app-conventions-go.md`.
- [ ] **Time:** instants in UTC, dates and zoned times apart, the injected `now`, no ambiguous parsing, formatting only at the edge, daylight saving tests where it matters. Rule 11 in `guide/app-conventions.md` or `guide/app-conventions-go.md`.
- [ ] **Database:** snake_case plural tables, a server-made time-sortable `id`, `created_at` and `updated_at`, `<table_singular>_id` foreign keys with an index, check-constrained enums, `is_`/`has_` booleans, soft delete only where decided, a forward-only migration safe to roll out, important actions audit-logged. Rule 12 in `guide/app-conventions.md` or `guide/app-conventions-go.md`.
- [ ] **Logging:** only through the logger, one JSON line with the standard fields, the right level, nothing secret or personal, nothing in a loop, an error logged once at the boundary. Rule 13 in `guide/app-conventions.md` or `guide/app-conventions-go.md`.
- [ ] **Events:** every new event is in the registry with typed props, an owner and a date; sent only through `track()`; no personal data; important facts on the server. Rule 14 in `guide/app-conventions.md` or `guide/app-conventions-go.md`.
- [ ] **Env:** a new variable is in `.env.example` (with its metadata line), the env schema and the docs, all in this diff; only the one typed config reads env. Rule 16 in `guide/app-conventions.md` or `guide/app-conventions-go.md`.
- [ ] **Translations:** strings in the module's one text file, or its message keys if translation is on; none built by concatenation. Rule 17 in `guide/app-conventions.md`.
- [ ] **Access:** owner filters in the repository, or `check(user, action, object)` through the port; no scattered role checks; someone else's object returns "not found". Rule 18 in `guide/app-conventions.md` or `guide/app-conventions-go.md`.
