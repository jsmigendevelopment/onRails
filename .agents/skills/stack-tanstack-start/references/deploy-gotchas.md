# Deployment gotchas

Load this when you build or deploy an environment, run a test against a deployed URL, or troubleshoot a preview or a Lighthouse run. These are Gotchas 15, 22, 29, 30, 35 and 36 of [the entry file](../SKILL.md) (`../SKILL.md`), kept under their numbers; the deploy steps themselves are in its Environments and deploys section.

15. Edit `wrangler.jsonc`, never `dist/server/wrangler.json`. `pnpm typecheck` reruns `wrangler types`. Secrets go in `src/env.d.ts`.
22. `vite preview` serves JS uncompressed, so Lighthouse there overstates transfer and LCP. `pnpm lhci` runs `wrangler dev -c dist/server/wrangler.json`, which compresses. It clears `.lighthouseci/` first, or old runs are averaged in. Lighthouse 13 renamed `third-party-summary` to `third-parties-insight`; asserting the old id passes without checking.
29. The environment is chosen at **build** time: `CLOUDFLARE_ENV=test pnpm build`, then `wrangler deploy` (its `--env` must match or be left out). The build leaves `.wrangler/deploy/config.json`, which redirects later wrangler commands to the flattened config: pass `-c wrangler.jsonc` to D1 commands and `wrangler types`, and delete that file before `wrangler secret put --env` (setup-cloudflare does).
30. `wrangler d1 time-travel info` is remote-only and takes no `--remote`. Its `--json` prints `{ bookmark, … }`; parse from the first `{`.
35. `pnpm exec playwright test` with `BASE_URL` set skips the local web servers: that is how the deploy scripts test a deployed URL. The rate-limit tests skip there (the edge sets the client address). Pass projects as `--project=desktop`: `--project desktop e2e/x.spec.ts` reads the file as a second project name.
36. `vite preview` reads vars from `dist/server/wrangler.json` and `.dev.vars`; with `CLOUDFLARE_INCLUDE_PROCESS_ENV=true` it also takes them from the shell, on top of the config. That is how the e2e suite previews one build launched, not launched and password-gated.
