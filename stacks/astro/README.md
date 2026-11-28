# Astro stack pack

A static content site for blogs, marketing pages, portfolios and docs. Astro builds typed Markdown and MDX into HTML. Cloudflare Workers serves the files through static assets. The starter ships with plain links, semantic HTML, an RSS feed, a sitemap and Tranquiliti family themes.

## Start a site

Use Node 24.16+ on the 24 line (or Node 26.3+) and pnpm 11.25.0. From a project initialized with an onRails kit that lists Astro, run:

```sh
npx onrails add astro
pnpm install --frozen-lockfile
pnpm dev
```

Open http://localhost:4321. The homepage links to both sample posts. Edit the name, description and theme in `src/site.config.mjs`, and replace `public/favicon.png` and `public/og.png` with the site's own images. Set `SITE_URL` to the intended public origin so canonical URLs, Open Graph, RSS and the sitemap agree. A local build defaults to `http://localhost:4321`.

## Publish content

Add a `.md` or `.mdx` file to `src/content/posts/` and open a pull request. The file path gives the public slug. Astro checks the frontmatter against `src/content.config.ts` and fails the build on invalid content.

```yaml
---
title: A short title
description: The summary used in the index, open graph metadata and RSS.
date: "2026-11-28"
draft: true
---
```

The body can use Markdown or Astro components via MDX, as shown in `working-in-the-open.mdx`. Clear `draft` when the post is ready. Drafts are omitted from the site, feed and sitemap in every build. For a visual editor, opt in to [local Keystatic authoring](recipes/keystatic.md). The default install has no CMS dependencies or admin routes.

For a data-driven site, follow Tranquiliti's pattern. Keep generated snapshots in `src/data/`, share a Zod schema between the collector, test and build, and publish only validated changes. Run scheduled refresh from the host task scheduler and update the site's timestamp only when the data changes. For a multi-host variant, Launchpad maps an allowlist of hostnames to prerendered pages and returns 404 for unknown hosts. Those are extension patterns for projects that need them. [Tranquiliti site](https://github.com/jsmigendevelopment/tranquiliti-site) · [Launchpad](https://github.com/jsmigendevelopment/launchpad)

## Inject a family theme

The layout puts `data-theme` and `data-mode` on `<html>`. Components use semantic CSS properties and never need the palette ID. `system` follows the OS preference. `dawn` and `moon` select explicit light and dark palettes, including with JavaScript disabled.

Copy an overlay from the family's `docs/design/themes/` into `tokens/<id>.tokens.json` and set `site.theme` to its ID. The compiler merges the overlay with `base.tokens.json`, validates the contract and emits scoped CSS at build time. The starter includes the onRails and BuildLOG palettes from Tranquiliti. [Token source](https://github.com/jsmigendevelopment/tranquiliti/tree/ce0f1dc68ef2e035528b283877031715cff9aa71/docs/design/themes)

## Run the local gate

```sh
pnpm exec playwright install chromium
pnpm check:merge
```

| Command              | What it runs                                                                                                                  |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `pnpm check`         | Lint, Astro type and content checks, unit tests and the static build                                                          |
| `pnpm test:e2e`      | Build and serve an isolated copy, then run Playwright on desktop and phone                                                    |
| `pnpm lhci`          | Enforce Lighthouse 100 in performance, accessibility, best practices and SEO, plus CLS 0 and the compressed JavaScript budget |
| `pnpm check:budgets` | Check that the build in `dist/` ships under 30,000 Brotli-compressed JavaScript bytes                                         |
| `pnpm check:merge`   | Run `check`, Playwright, the JavaScript budget and Lighthouse before review                                                   |

The browser suite checks axe and zero layout shift for the homepage, both kinds of posts and a 404 in light and dark mode. It also exercises the site with JavaScript disabled and verifies reduced motion, theme overrides, metadata, the feed and draft exclusion. Reports go to `test-results/`. Set `ci = "local"` in the project's `docs/stack.md`. The pack ships no GitHub Actions workflows.

On Windows the browser launcher maps the checkout to a short `subst` drive and preloads the realpath workaround from #786. It releases the drive and stops the server on exit. The server uses an OS-assigned loopback port per run. If Chromium is already installed or you need to point Playwright at your installed headless shell, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to the executable's full path. For example, in PowerShell:

```powershell
$env:PLAYWRIGHT_CHROMIUM_EXECUTABLE = 'C:\path\to\chrome-headless-shell.exe'
pnpm test:browser
```

## Deploy a private test site

The `preview` environment in `wrangler.json` uses a separate Worker and disables both `workers.dev` and version preview URLs.

1. Pick a dedicated hostname on a Cloudflare zone you manage. Set a unique `env.preview.name` and add `{ "pattern": "review.example.com", "custom_domain": true }` as the only entry in `env.preview.routes`.
2. Set up a hostname-wide Cloudflare Access application with an allow policy for the reviewers. The hostname must already be proxied and return the unauthenticated Access login redirect before the first deploy. For a new hostname, use a temporary proxied A record so Access can answer before attaching the Worker. An existing CNAME blocks Cloudflare from creating a Worker custom domain. [Cloudflare custom domain access](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/#require-sign-in-for-a-custom-domain)
3. Export `SITE_URL` with the site's public HTTPS origin, distinct from the review hostname. Authenticate Wrangler for the project. If a user-level `CLOUDFLARE_API_TOKEN` overrides a working OAuth login and lacks account-read permission, set `WRANGLER_AUTH=oauth` to omit the token from the Wrangler subprocess.
4. Run `pnpm deploy:test`. The command confirms the Access challenge before and after deploy. It builds a separate copy with `noindex` and a crawl block, keeps the public canonical origin, and uploads only to `--env preview`.

`pnpm deploy:test --dry-run` builds and validates the preview bundle locally without credentials. The pack has no production deploy command.

## Verification

A fresh `onrails add astro` scaffold passed all seven unit tests and 24 Playwright tests on Linux Chromium 154. Axe reported zero violations on desktop and phone in light and dark mode. The four mobile Lighthouse audits on the homepage and MDX post scored 100 in all categories with CLS 0. The default build shipped 0 Brotli bytes of JavaScript. The optional Keystatic editor saved a schema-valid Markdown draft on Linux, and the standard build excluded the draft and editor routes. The shipped preview has been bundled with Wrangler dry-run. Native Windows execution, Cloudflare Access and the live preview deploy need verification in their target environments.
