# Add a mobile module

`<f>`: the module name, kebab-case. `<r>`: the resource it reads, from `packages/contracts`. No `ApiClient` method for a call yet? Follow [`contract.md`](contract.md) first.

1. `src/modules/<f>/api/<f>-api.ts`: cache keys and the calls it makes through `ApiClient`.
2. `hooks/use-<f>.ts`: TanStack Query hooks that take the client from `useApi()`. Mutations invalidate the module's keys.
3. `ui/screens/<f>-screen.tsx` with loading, empty, error and data states, and `ui/components/`. Use `components/ui` (Button, TextField, Screen) and `components/states.tsx`; add a kit component there rather than restyling one inline.
4. A thin route in `src/app/` that renders the screen. Route tests go in `src/test/`, never in `src/app/` (Expo Router loads them as routes).
5. Tests first: `renderWith(<Screen />, { api: fakeApi({ <r>: { list: jest.fn()... } }) })` from `src/test/render.tsx`. Unfaked methods reject, so a stray call fails. Query by role and label.

From the entry's Conventions (`../SKILL.md`), read only "A module never imports" and "**Call the API:**". Read "**Add a native package:**" or "**Add a variable:**" only when the module needs one.
