# TanStack recipes

One file per library. Each quotes TanStack's one-paragraph agent prompt, records the npm version checked, checks every API the prompt names against the package's source, and adds the kit's rules and a "Done when" list a reviewer can check.

**Load one** only when an issue's `Recipes:` line names it (the `issues` and `build` skills). Each library is the kit's default for its area (`idea`'s `references/stack.md`, the owner's decision of 2026-11-23), installed by the first issue that needs it, never up front.

## Routes and server data

Choosing between routing and query guidance? Pick by the area the work touches, read "Kit rules" below, and stop before "Other recipes".

| Recipe | Area | Package, version checked 2026-11-23 |
|---|---|---|
| [`start.md`](start.md) | TanStack Start apps: routes, server functions, SSR | `@tanstack/react-start` 1.169.7 |
| [`router.md`](router.md) | routes, params, search params, links | `@tanstack/react-router` 1.170.46 |
| [`query.md`](query.md) | server data | `@tanstack/react-query` 5.108.3 |

## Kit rules for every recipe

On top of TanStack's:
- Exact version, after re-checking the registry (the `dependencies` skill). A newer stable is fine; re-check the APIs the recipe names.
- Design tokens only: no raw colours or arbitrary Tailwind values; shadcn/ui primitives for controls.
- Designed states: loading (a skeleton in the loaded shape), empty (icon or illustration, a sentence, the next action), error (`ErrorState`, a reference id for unexpected failures).
- Accessible: semantic elements, a name for every control, keyboard paths, visible focus, reduced motion, axe clean in both themes (`e2e/a11y.spec.ts`).
- State order: local, then the URL (search params), then a Zustand store. Server data only in TanStack Query.
- Lint passes without exceptions; an `eslint-disable` needs a reason and an issue.
- A library a route imports for its loader, `validateSearch` or `params` ships in every page's entry chunk: keep those imports tiny, load the library in the route's component, and check `pnpm check:budgets`.

## Other recipes

| Recipe | Area | Package, version checked 2026-11-23 |
|---|---|---|
| [`form.md`](form.md) | forms | `@tanstack/react-form` 1.33.5 |
| [`table.md`](table.md) | data grids | `@tanstack/react-table` 9.3.1 |
| [`charts.md`](charts.md) | charts | `@tanstack/charts` 1.5.0 |
| [`markdown.md`](markdown.md) | rendered Markdown | `@tanstack/markdown` 1.2.1 |
| [`highlight.md`](highlight.md) | code highlighting | `@tanstack/highlight` 1.2.12 |
| [`virtual.md`](virtual.md) | long lists | `@tanstack/react-virtual` 3.14.28 |
| [`hotkeys.md`](hotkeys.md) | keyboard shortcuts | `@tanstack/react-hotkeys` 0.27.2 (young: pin exactly) |

**Prompts:** the "Copy prompt" button on each library's tanstack.com page; source `TanStack/tanstack.com`, `src/components/landing/<Library>Landing.tsx` at `bc3e24a` (2026-11-23), the same prompts the owner collected that day (issues #7 and #9). API checks read each library's own repository at the commit its recipe names.
