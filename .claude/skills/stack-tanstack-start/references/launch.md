# Coming soon and going live

Load this to check launch state, prepare a launch or close the site again. Going live is always-stop: an agent never changes `env.production.vars.LAUNCHED` unless the person says go live in their own words in this session.

`LAUNCHED` is a var in each environment's `vars` in `wrangler.jsonc`: `"true"` at the top level (local dev) and in `env.test`, `"false"` in `env.production`. Only the exact string `"true"` opens the app; unset or anything else is "Coming soon". The guard (`src/server/request-guards.ts`) runs first, so that page ships no script and no bundle link.

When the person says go live in their own words in this session:

1. Ask once more, plainly: "Going live makes the app public at <SITE_URL> and lets search engines in. Go live now?" Wait for a yes: going public is on the always-stop list.
2. Check and report: `SITE_URL` is set on production, the last production deploy is green, Clerk and other keys are live if the app needs them, and the person has tried the app on test.
3. A pull request that sets `"LAUNCHED": "true"` in `env.production.vars` and nothing else. It closes no feature issue. After merge and the person's yes, `pnpm deploy:production --confirm "deploy production"`; its smoke test then checks the real app, not Coming soon.
4. Write the date and the person's yes to `docs/decisions.md`.

To close the site again (an incident), the same pull request with `"false"`, also with the person's yes. Cron triggers and queue consumers still run while production is not launched: they are not HTTP.
