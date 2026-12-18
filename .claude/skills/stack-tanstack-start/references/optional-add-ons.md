# Optional add-ons

Load this when selecting or applying a pack extension: one of the choices below, or an add-on from `stacks/tanstack-start-addons/` (`npx onrails add tanstack-start --list-addons` lists them). A change that uses none of them skips this file.

- **Local-first with Dexie:** IndexedDB as the client's owner of a resource, an outbox synced with last-write-wins on a server `version`, and undo history from Immer patches. One owner per resource: never the same rows in TanStack Query and Dexie. Add client-made ids, `baseVersion` and tombstones to the server side when you do.
- **Prerendered marketing pages:** `prerender` in `tanstackStart()` for pages that don't depend on the session; they are served without running the Worker. A prerendered page can't carry a per-response nonce: give it a hash-based CSP built from the final HTML instead, in its own `_headers` rule. List unlinked pages in `pages[]`.
- **A static 404 for unknown URLs:** only once every page is prerendered (`not_found_handling: "404-page"`); until then the Worker renders the 404 and scanner paths are answered without a render.
- **File uploads** to R2 through a server route, not a server function, with its own body cap (`r2-uploads` add-on).

The add-ons in `stacks/tanstack-start-addons/` follow the environments: each binding goes in all three blocks, `sentry` and `jobs` replace the pack's `src/server.ts` with one that wraps it, `beforeStart` first (so the guards still run), and third-party origins go in `CSP_EXTRA`.
