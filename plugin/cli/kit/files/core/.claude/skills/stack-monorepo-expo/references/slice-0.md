# Slice 0: apply the pack

Steps for a new workspace, in order. A change in an existing workspace skips this file.

Resuming? If `apps/mobile/app.json` and `apps/web/wrangler.jsonc` exist, start at step 2; if one is missing, its copy failed: redo step 1 for it.

1. In the new project folder:
   ```sh
   npx degit jsmigendevelopment/onRails/stacks/monorepo-expo .
   npx degit jsmigendevelopment/onRails/stacks/tanstack-start apps/web
   ```
   degit fails? Sparse-clone the kit and copy both folders, as in `stack-tanstack-start` (slice 0, step 2).
2. Fold the web pack in: copy any `allowBuilds` or `minimumReleaseAgeExclude` entries the root `pnpm-workspace.yaml` lacks from `apps/web/pnpm-workspace.yaml`, then delete that file, `apps/web/pnpm-lock.yaml` and `apps/web/lefthook.yml`. Move `apps/web/.github/dependabot.yml` to `.github/` with npm `directory: /`; delete the rest of `apps/web/.github/`. In all three `vars` blocks of `apps/web/wrangler.jsonc`, set `"CLERK_ALLOW_NATIVE_TOKENS": "true"` and `"CLERK_NATIVE_APP_CLAIM": "<repo name, lowercase>"`. Why: mobile tokens have no Origin, so no `azp`; the web pack refuses them without the flag and an `app` claim equal to that value (`stack-tanstack-start`, Sign-in). The person adds the claim in Clerk: give them the "Setup step for you" in the `secrets` skill's Clerk file (a mobile app). Until then every mobile call is a 401 and the Worker log says nothing; flag on with no value logs `clerk_native_claim_missing`.
3. Rename: `name`, `slug`, `scheme`, `ios.bundleIdentifier`, `android.package` in `apps/mobile/app.json`; `appId` in `apps/mobile/e2e/*.yaml`; the workspace and scheme in `e2e:build:ios` (`apps/mobile/package.json`); then the web pack's own slice 0 renames.
4. `pnpm install`. Then show the person both apps (`build`, "Show it"), the web app's one look: skip the web pack's own `pnpm dev` step later. Web: `pnpm -C apps/web dev` on http://localhost:3000; screenshots with `pnpm -C apps/web exec playwright screenshot ...` (Playwright is in `apps/web` only). Mobile: `pnpm --filter mobile dev --go`, then scan the QR code in Expo Go, or press `i` or `a` for a simulator; without `--go` it targets a development build. No keys? Both run with sign-in off. Then `pnpm check`. Install and check must both pass before you change anything. Commit the new `pnpm-lock.yaml`: the pack ships none, and the merge gate installs with `--frozen-lockfile`.
5. Prove the boundaries once: add `import '../../../web/src/lib/page'` to a file in `apps/mobile/src/lib/`, see `pnpm lint` fail, delete it.
6. Fill in "Commands that work here" in `AGENTS.md` from the README's Commands table, and write `ci = "local"` in `docs/stack.md`. Neither pack ships a GitHub Actions workflow: never add or wait on one. A tool's docs say "add this workflow"? Run its commands from the session as a package script. Ask the person for the test and production web URLs (each becomes `EXPO_PUBLIC_API_URL` for its EAS environment). On Full, don't ask: use each Worker's `workers.dev` address for now and park a custom domain under "Waiting on you". Clerk, the Expo account, store accounts and every EAS command stay with the person.
7. This skill doesn't set up Cloudflare itself: the web pack's slice 0 does, and its step 9 offers Cloudflare's agent tools (`stack-tanstack-start/references/cloudflare-agent-setup.md`). Offer them once for the whole repo, after a yes, never per workspace.
8. The web pack needs `/api/v1` server routes before the mobile app shows data. That is its own issue: the contract is in `packages/contracts/src/routes.ts` and the README's API table.
