# Recipe: TanStack Charts

Load for an issue whose `Recipes:` line says `charts`. Also read `dataviz` for chart form and colour, if available.

## The official prompt

> Using TanStack Charts and the accounts array in this project, plot monthlyRevenue on x and retention on y. Size each point by seats with an explicit square-root radius scale, color it by segment, and preserve the original Account rows for typed tooltip and focus callbacks. Use the compact linear scale from @tanstack/charts/scales/linear so TanStack Charts can infer the domains, add the tooltip behavior from @tanstack/charts/tooltip, and render it through the React adapter with a useful ariaLabel.

Source: tanstack.com/charts, "Copy Charts prompt" (`TanStack/tanstack.com` `src/components/landing/ChartsLanding.tsx`, commit `bc3e24a`), read 2026-11-23. Its `accounts` array is made up; the rules below carry over.

## Version

Install `@tanstack/charts` **1.5.0** only (npm, checked 2026-11-23; MIT; each framework adapter is a subpath and an optional peer). Skip `@tanstack/react-charts` 1.5.0: a separate wrapper the docs don't use.

## API check

Read in `TanStack/charts` at `b236dae` (2026-11-07, package version 1.5.0). Present: `defineChart`, root marks (`dot`, `lineY`, `barY` and more), `scaleLinear` from `@tanstack/charts/scales/linear`, `tooltip` from `@tanstack/charts/tooltip`, and `Chart` from `@tanstack/charts/react` with `definition`, `ariaLabel`, `height`, `initialWidth` and `onFocusChange` (typed with the original row). Dot marks take `rScale`.

**Not in the package:** a square-root scale. The docs (`concepts/scales-and-d3.md`) inject `scaleSqrt` from `d3-scale`, only a transitive dependency. Add `d3-scale` to the app (checked and pinned like any package) or pass a plain function: `rScale: (seats) => Math.sqrt(seats) * k`. For 1.5.0 read the `v1.5.0` tag's docs; `main` can run ahead of the release.

## The kit's rules on top

- **Colours from tokens:** read the chart palette from CSS variables in `src/styles.css`. A new chart token is the person's call. No hex in components: lint refuses raw colours.
- **Accessible:** a specific `ariaLabel` ("Monthly revenue against retention, sized by seats"), keyboard focus through the built-in focus behaviour, and the numbers as text too (a table or summary beside the chart). Add a legend and labels or shapes: colour is never the only channel.
- **SSR:** the React adapter renders SVG on the server. Give `initialWidth` and `height` so the server markup has the real size (no layout shift). Use `ssr: 'data-only'` only if a chart truly can't render on the server.
- **Definitions** at module scope, or `useMemo` when they capture props.
- **States:** a same-height skeleton of the chart's box, `EmptyState` for no data, `ErrorState` for a failed load.
- **Cost:** import only the subpaths used, lazy-load a chart below the fold, and record the chunk size in the pull request.

## Done when

- [ ] The chart has a specific `ariaLabel`, a text alternative for its numbers, and works by keyboard.
- [ ] Colours come from tokens and pass contrast in both themes (axe, and the screenshot baselines).
- [ ] The server render has the final size: no layout shift on hydration.
- [ ] Empty, loading and error states are designed and tested.
- [ ] Tooltip and focus callbacks are typed with the app's own row type.
