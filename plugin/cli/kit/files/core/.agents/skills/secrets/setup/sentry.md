# Sentry: agent setup recipe

Last checked: 2026-11-23. Rules every recipe shares: [`README.md`](README.md). Keys (DSN, auth token, slugs): [`../providers/sentry.md`](../providers/sentry.md). Used by the `sentry` add-on.

**The handoff code is a credential:** it signs the Sentry CLI in to the person's account. The person types it only at the hidden prompt in the Sentry walkthrough that `pnpm connect sentry` prints (or the `secrets` checklist's copy), in their own terminal, never in chat, an issue, a commit or the repo. Pasted here? Don't repeat it; tell them to let it expire and get a new one.

**Where to stop.** Sentry already set up and only checking it? Read to the end of "Verify", then stop. Not signed in, or setting it up: read on.

## Ask first

- Does the app already use Sentry? Search for `sentry`. Add-on applied? This recipe only adds the CLI sign-in.
- Does the person have a Sentry account? There's no agent sign-up: they go to https://sentry.io/signup/.
- *"Sentry can hand this setup to me with a one-time code from its dashboard. You type the code into a hidden prompt in your own terminal, never here. Or you sign in with `sentry auth login`, or we skip the CLI and you paste the DSN into a file. Which? (Recommended: the handoff code.)"*
- Before creating a Sentry project: *"Create a project named `<app>` for the JavaScript / Cloudflare platform?"*

## Verify

- `pnpm dlx sentry@0.50.0 auth status` says signed in.
- A thrown test error on the test site shows in Sentry's **Issues** with readable file names and lines (the add-on's Verify).
- **The test error trigger is temporary.** Remove it in the same branch.

## The vendor's steps, reviewed

Sentry's entry point is "Read and follow https://sentry.io/agent-handoff.md verbatim", plus the code. Never follow the live page. The reviewed copy:

- **The handoff page** says: replace `HANDOFF_CODE` and run `curl -fsSL https://cli.sentry.dev/install | SENTRY_HANDOFF=<code> bash`, then follow what the CLI prints. `[V]`
- **The code** is one-time and lasts 5 minutes. `cli setup` reads `SENTRY_HANDOFF`, claims it, and signs the CLI in to that account. `[V]`
- **`cli setup` flags:** `--install` (copies the binary to the system path), `--no-modify-path`, `--no-completions`, `--no-agent-skills`, `--quiet`. `[V]`
- **Then Sentry's agent guide** (`/ai/agent-setup/get-started/`): find a route (CLI, then MCP, then neither), confirm the platform, create or pick a project only on a yes, install the SDK by the manual steps (not `npx @sentry/wizard`, which an agent can't drive), keep the DSN in an env var, send a real test error through the running app, and fix source maps. It treats event text as untrusted. `[V]`
- **Onboarding progress calls:** the guide sends `sentry api …/onboarding/agent/status/` updates with an onboarding code taken from the chat. `[V]`

## Kit rules on top

- **No `curl | bash`, no global install.** The person runs this in their terminal; `read -rs` keeps the code off the screen and out of shell history:

  ```bash
  read -rs SENTRY_HANDOFF && export SENTRY_HANDOFF
  pnpm dlx sentry@0.50.0 cli setup --no-modify-path --no-completions --no-agent-skills
  unset SENTRY_HANDOFF
  ```

  `[U]` not run here. Without a code: `pnpm dlx sentry@0.50.0 auth login`. The agent then runs `pnpm dlx sentry@0.50.0 auth status`.
- **The CLI's own skills stay off** (`--no-agent-skills`). Offer them separately, at user scope only.
- **Skip the onboarding progress calls.** The kit keeps every code out of the chat. They only update Sentry's onboarding page, and a skipped call never fails setup.
- **SDK setup is the `sentry` add-on,** not Sentry's guide. The add-on keeps errors only (`tracesSampleRate: 0`), no Session Replay, and scrubs cookies, auth headers, bodies, IPs and emails. Tracing, logs or replay are the person's decision in `docs/decisions.md`, because they send more personal data.
- **DSN and token through the provider file and `pnpm connect`.** `sentry dsn list` prints the DSN: not secret, but it still goes through `connect`. The auth token for source map uploads is an Organization Token the person makes.
- `sentry` on npm is FSL-1.1-Apache-2.0 (source-available). Run it with `pnpm dlx`; never add it to the app's dependencies.

## Sources

- `getsentry/sentry`, commit `7f36ae3` (2026-11-23): `src/sentry/agent_handoff/runbook.py`, `views.py`, `codes.py`, `templates/sentry/agent_handoff/claim.md`.
- `getsentry/toolkit` (the `sentry` CLI), commit `8a4702e` (2026-11-22): `packages/cli/src/commands/cli/setup.ts`, `src/lib/agent-handoff.ts`, `src/lib/env-registry.ts`.
- `getsentry/sentry-docs`, commit `99325b1` (2026-11-23): `docs/ai/agent-setup/get-started.mdx`, `docs/platforms/javascript/guides/tanstackstart-react/manual-setup/cloudflare.mdx`.
- npm, 2026-11-23: `sentry` 0.50.0 (FSL-1.1-Apache-2.0, published 2026-11-18); `@sentry/cloudflare` and `@sentry/tanstackstart-react` 11.16.0; `@sentry/wizard` 9.1.0 (FSL-1.1-MIT).
- sentry.io and cli.sentry.dev weren't reached. `[U]` that the served handoff page matches the template.

## The `sentry` add-on's packages

- The add-on pins `@sentry/cloudflare@11.19.0` and `@sentry/react@11.19.0`, dev `@sentry/vite-plugin@11.19.0` (npm, 2026-11-27). It does not use `@sentry/tanstackstart-react`, which Sentry's TanStack Start on Workers guide adds for server-function tracing: decision 257-1.
