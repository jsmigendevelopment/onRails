# analytics

Cloudflare Web Analytics: page views, referrers and Core Web Vitals with no cookies and no consent banner.

| | |
|---|---|
| **Choose it when** | the person wants visit counts and slow pages, not funnels or per-user tracking |
| **Alternatives** | Plausible or Umami (self-hosted, still cookie-free); PostHog when you need funnels, events and session replay |
| **Env vars** | `VITE_CF_BEACON_TOKEN` (build time; public, it ends up in the HTML) |
| **Packages** | none |
| **With a Go backend** | fits: it is a browser script, so the backend makes no difference |
| **Issue** | `Skills: build, web-performance` · lane `tiny` |
| **Vendor setup** | none for this add-on. Picked PostHog instead? Follow `.agents/skills/secrets/setup/posthog.md` |

## What it adds

- `src/components/web-analytics.tsx`: renders the beacon `<script defer>` only with a valid site token. No inline JavaScript, so a CSP that allows the beacon host is enough. Without a token: no analytics, no third-party request.
- `src/components/web-analytics.test.ts`: no or bad token renders nothing; a good one renders exactly one external script.

## Apply

1. Copy `files/` into the project root. The CLI does this step: `npx onrails add tanstack-start/analytics`.
2. In `src/routes/__root.tsx`, import the component and render it in `RootDocument`, just before `<Scripts />`:
   ```tsx
   import { WebAnalytics } from '@/components/web-analytics'
   ```
   ```tsx
   <body>
     {children}
     <WebAnalytics token={import.meta.env.VITE_CF_BEACON_TOKEN as string | undefined} />
     <Scripts />
   </body>
   ```
3. Add the name to `.env.example`, with no value:
   ```sh
   # Cloudflare Web Analytics site token (dashboard: Analytics & Logs > Web Analytics > Add a site).
   # Public: it is baked into the HTML at build time. Empty means no analytics.
   VITE_CF_BEACON_TOKEN=
   ```
4. Allow the beacon and its endpoint in `CSP_EXTRA` in `src/lib/security-headers.ts`, the pack's one place for CSP additions (never the header string in the guard):
   ```ts
   export const CSP_EXTRA: Readonly<Record<'script' | 'connect' | 'img' | 'frame', readonly string[]>> = {
     script: ['https://static.cloudflareinsights.com'],
     connect: ['https://cloudflareinsights.com'],
     img: [],
     frame: [],
   }
   ```
   Then set the expectation in `src/lib/security-headers.test.ts` ("adds origins from CSP_EXTRA, and ships with none") to these two origins, so nothing else gets opened. `public/_headers` needs no change: its baseline has no `script-src`.
5. Set `VITE_CF_BEACON_TOKEN` (read at build time, not a secret) in the shell that runs `pnpm deploy:test` or `pnpm deploy:production`. Ask the person to create the site in the Cloudflare dashboard; it's free.
6. Sort imports and format this add-on's files only. Make the Worker's types first: `worker-configuration.d.ts` is git-ignored, so a fresh copy has none, and without it the typed fixes drop needed type assertions and typecheck fails.
   ```sh
   pnpm cf-typegen &&
   pnpm exec eslint --fix src/components/web-analytics.tsx src/components/web-analytics.test.ts src/routes/__root.tsx src/lib/security-headers.ts src/lib/security-headers.test.ts &&
   pnpm exec prettier --write src/components/web-analytics.tsx src/components/web-analytics.test.ts src/routes/__root.tsx src/lib/security-headers.ts src/lib/security-headers.test.ts
   ```
   The `&&` stops the step if the types can't be made. Never `eslint --fix .` here: it can rewrite files this add-on never touched.
7. `pnpm check`.

## Verify

- `pnpm test` runs the three beacon tests.
- `pnpm build && pnpm preview`, then `curl -s <the URL it prints> | grep -c beacon.min.js` prints `0`. (The URL string is in the client JS either way; with no token the tag is never rendered.)
- `VITE_CF_BEACON_TOKEN=<32 hex chars> pnpm build && pnpm preview`: the same `curl` finds one `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon=...>`, and the browser console shows no CSP error. `pnpm test:e2e` still passes: without a token no test loads the beacon.

## Not verified here

Real page views arriving in the Cloudflare dashboard (needs a deployed site and a real token).

On a Cloudflare zone you own, the dashboard can also inject the beacon itself ("automatic setup"). Use one or the other, never both, or every view counts twice.
