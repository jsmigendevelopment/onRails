# Change it safely

Load this before changing a budget, a security header or the CSP, a limit, the crawler policy, a path a protected test site leaves open, a variable or a binding. Each item names every file that changes together. `SKILL.md` keeps the rules for every change (`pnpm check` green, never weaken a check, public versus private values).

A page or route chunk grew, or a budget fails: read [A budget](#a-budget) and stop. Any other change: skip to [Paired file changes](#paired-file-changes).

## A budget

**A budget:** `scripts/budgets/check-budgets.ts`, gzip bytes per page (initial JS, route JS, CSS) and per lazy chunk. Over budget? In this order:

1. Find what grew (`pnpm check:budgets --json`, then grep the chunk).
2. Then lazy-load heavy client-only code the first paint doesn't need.
3. Lower a budget when the app shrinks; raise one only with the cause in the pull request.

Measured 2026-11-23, initial: `/` 136.4 KB, `/notes` 143.9 KB, a note's page 144.0 KB (about 8 KB of each is its own route chunks). Lazy: Clerk 34.3 KB, the note forms 36.7 KB (TanStack Form and classic Zod, `lazy-note-forms.tsx`, with a form-shaped skeleton while loading), the toaster (Sonner) 9.2 KB. Research target: 150 KB gzip per page.

## Paired file changes

- **A security header:** change `SECURITY_HEADERS` and the `/*` block of `public/_headers` together (the unit test fails otherwise). Never let two `_headers` rules matching one file set the same header: Cloudflare joins them with a comma.
- **The CSP:** change `pageCsp()`, never the header string in the guard. To allow a third-party service, add its exact origin to `CSP_EXTRA`. Never add `'unsafe-inline'`, `'unsafe-eval'`, `'strict-dynamic'` or `*` to `script-src`. An inline script needs `nonce={useRouter().options.ssr?.nonce}`. Run `pnpm test:e2e`: the per-route test fails on any violation.
- **A limit:** `MAX_BODY_BYTES` for server functions; `ratelimits` in `wrangler.jsonc` for the rate (10- or 60-second periods, per location and approximate: a burst guard, not a quota). A daily quota needs storage (D1 or a Durable Object). Put certain junk in a Cloudflare WAF rule, where a block isn't even counted.
- **The crawler policy:** `AI_TRAINING_CRAWLERS` in `src/lib/seo-files.ts`. Re-check names in each vendor's docs. Cloudflare's AI "Training" setting must be Allow or Disallow, never Block (Block also stops Google, Bing and Apple search). The person changes dashboard settings.
- **A path a protected test site must leave open** (a signed webhook): add it to `OPEN_PATHS` in `src/lib/open-paths.ts` (exact, or a prefix ending in `/*`), update its unit test, and rerun setup-cloudflare: it updates the Access app's public paths, which the Worker's JWT check skips too. Never open a page or `/api/v1`.
- **A variable:** add it to `src/lib/env-schema.ts`, `.env.example` and, for a secret, `src/env.d.ts`. Build-time values are public; secrets are runtime only, set per environment (`wrangler secret put NAME --env test`).
- **A binding** (queue, bucket, var, Hyperdrive): add it at the top level and inside `env.test` and `env.production` with that environment's resource name. Add a var to that environment's existing `"vars"` block, never a second `"vars"` key (the later one wins and drops `LAUNCHED`, which closes the site). Bindings are not inherited: a missing one becomes optional in the generated types and `pnpm typecheck` fails. Then rerun `setup-cloudflare`.
