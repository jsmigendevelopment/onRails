# Recipe: TanStack Highlight

Load with an issue whose `Recipes:` line says `highlight`: showing code with syntax colours.

## The official prompt

> Add web-first syntax highlighting with TanStack Highlight. Register only the languages the site uses, share the synchronous highlighter between SSR and the browser, and theme its stable semantic classes with CSS. Use code-fence metadata, line decorations, or exact character ranges where useful, and preserve one compact markup tree across themes.

Source: tanstack.com/highlight, "Copy Highlight prompt" (`TanStack/tanstack.com` `src/components/landing/HighlightLanding.tsx`, commit `bc3e24a`), read 2026-11-23.

## Version

`@tanstack/highlight` **1.2.12** on npm, checked 2026-11-23 (MIT, no peers).

## API check

Read in `TanStack/highlight` at `56630d1` (2026-11-14; npm 1.2.12 was published 2026-11-10, so re-check if the API matters). Present: `createHighlighter({ languages })` from `@tanstack/highlight/core`, languages one per subpath (`@tanstack/highlight/languages/tsx`), `createThemeCss` from `/theme` with themes from `/themes/*`, decorations (`{ lines, className }` and zero-based character ranges), fence metadata through the Markdown helpers, `createTanStackMarkdownHighlighter` at `/markdown`, and React helpers at `/react`. The output uses stable `th-*` classes (`th-code`, `th-token`, `th-keyword`, `th-line`). Every name in the prompt exists.

## Done when

Each check, then the kit's rule for it.

- [ ] Only the used languages are registered (no root import), and the chunk size is in the pull request. **Import** each language from its subpath. The root `@tanstack/highlight` is out: its `defaultHighlighter` uses `allLanguages`, which ships every grammar.
- [ ] Server and client markup match (no hydration warning in `e2e/security.spec.ts`'s console check). **One highlighter module** (`lib/highlighter.ts` or the module that owns code display), imported by the server render and the browser.
- [ ] Token colours pass contrast on the code background in both themes (axe and the screenshot baselines). **Theme with tokens:** map the `th-*` classes to the app's CSS variables in `src/styles.css`, light and dark under its `data-theme` selector, not a third-party theme's colours. **Decorations** for focus or diffs add a non-colour cue (a marker or label); the block keeps a text label for its language.
- [ ] Long lines scroll inside the block; the page reflows at 320 px. **The block:** `overflow-x: auto`, focusable with a label.
