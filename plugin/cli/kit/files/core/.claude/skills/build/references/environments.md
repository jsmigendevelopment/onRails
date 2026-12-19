# Environments and environment variables

Where each setting and secret lives, and the checklists to add a variable, rotate a key and onboard a teammate. The `secrets` skill runs the steps. Rule 16 in [app-conventions.md](app-conventions.md) is the short version.

Examples name the default stack (Cloudflare Workers, deployed from the agent's session); another host keeps the rule and swaps the tool. A Go service runs on Google Cloud Run with Neon (decision 340-1); its **Go service** form sits beside each example. No environment is deployed by GitHub Actions: every repo is `ci = "local"` (`docs/stack.md`).

**Where to stop.** Adding a setting that isn't secret? Read sections [1](#1-four-environments), [3](#3-settings-that-arent-secret-go-in-committed-config), [6](#6-one-typed-validated-env-schema), [7](#7-envexample-lists-every-variable) and [8](#8-adding-a-variable), then stop. A secret: read [4](#4-secrets-live-only-in-secret-stores) and [11](#11-how-agents-get-a-value-from-the-person) too. Access, rotation, onboarding: sections 5, 9 and 10.

## 1. Four environments

| Environment | What it is | Who deploys | Keys |
|---|---|---|---|
| **local** | the app on a developer's machine | the developer | test or sandbox keys, in their own `.env.local` |
| **test** | the shared test site. Main is deployed to it after each merge | the session (`pnpm deploy:test`; a Go service: `gcloud run deploy --source .` to its test service) | test keys, in the host |
| **preview** | one short-lived copy per pull request, if the host offers it | the session (`pnpm deploy:preview <n>`; a Go service: a tagged revision of the test service, `gcloud run deploy --no-traffic --tag`) | the test environment's values |
| **production** | the real app with real users | the session, only after the person's yes | production keys, only in the host |

**Agents get test keys only.** Production keys and settings stay with the person (the always-stop list in `AGENTS.md`), so a bad pull request can't reach production data.

## 2. Each developer has their own `.env.local`

Copy `.env.example` to `.env.local` and fill in your own test keys. It's git-ignored: never commit, share or paste it in chat. Agents never open it and name a variable only (rule 9 in `AGENTS.md`). A private file of test keys can be thrown away; a shared one can't be traced.

## 3. Settings that aren't secret go in committed config

A setting safe to read in public (an app name, a flag's default, a public URL, a Clerk publishable key) goes in committed config per environment, such as `vars` under each `env` in `wrangler.jsonc`, so it shows in review with history. A Go service sets every variable on every deploy (plain ones on the Cloud Run service): a new revision keeps the old values, so a variable left out stays as it was.

## 4. Secrets live only in secret stores

- **Runtime secrets:** the host's store, `npx wrangler secret put NAME --env test`. A Go service: Secret Manager. The person types the value into the git-ignored `.env.test.local`; `node .agents/skills/secrets/scripts/push-secrets.mjs --cloud-run` sends it on stdin, never in an argument, and the deploy wires it in (`--update-secrets`).
- **The deploy's own values** (the test site's smoke-test service token): the shell or a git-ignored `.env.cloudflare.local`, handed only to the smoke test.
- **Setup-only secrets** (setup-script tokens, a sign-in page's OAuth client secret such as `ACCESS_GOOGLE_CLIENT_SECRET`): a git-ignored file such as `.env.cloudflare.local`, or the shell, on the machine that runs the setup, never in the host. A Go service's one is the Neon API key, in `.env.neon.local`; its host login (`gcloud auth login`) is the person's own and leaves no file. The script sends it to the one service that needs it and never prints it.
- Never in the repo, committed config, a log, an error, the client bundle or a command-line argument (shell history, process list). Never a `VITE_` prefix: it ships to every browser. A secret in git stays in history forever.

## 5. Who can open each environment

| Environment | Default | Option |
|---|---|---|
| **test** and **preview** | open, but `noindex` | Cloudflare Access (a sign-in page: Google, GitHub and others, or a one-time PIN by email) or a password page. The person picks at setup; on Full, Access with Google, recorded as an AI pick, not reviewed |
| **production** | open to everyone (a "Coming soon" page until launch) | Access in front of all of it (an internal tool) or of some paths (`/admin/*`). A production change: dry run, then the person's yes |

With Access on, the app also checks Access's signed token on every protected request and refuses anything without a valid one, so a wrong Access setting fails closed. The deploy scripts' smoke tests use their own service token, one for test, one for production.

## 6. One typed, validated env schema

- `lib/env.ts` reads every variable through one Zod schema at startup; nothing else reads `process.env` or the Worker's `env`.
- A Go service reads one typed `Config` struct, loaded once in `cmd/api`; only `main` calls `os.Getenv`. Its shape is section 16 of [app-conventions-go.md](app-conventions-go.md#16-environment-variables).
- The schema marks each variable secret or public, server-only or client-safe.
- A missing or malformed variable fails startup **naming the variable, never its value:** `Missing env: CLERK_SECRET_KEY`.

## 7. `.env.example` lists every variable

Each variable, with no value, under one comment line in the `secrets` skill's format. `scope` lists `local`, `test` and `production`; previews use the test values.

```bash
# Clerk secret key · get it: https://dashboard.clerk.com → API keys · scope: local,test,production · secret: yes
CLERK_SECRET_KEY=
```

## 8. Adding a variable

One pull request, all four, or the next deploy or teammate breaks:
1. the line in `.env.example` (section 7);
2. the entry in `lib/env.ts` (a Go service: the `Config` struct field);
3. the docs: `docs/stack.md` for a new service, and the module's doc;
4. a setting that isn't secret: its value in committed config per environment (section 3).

Then the `secrets` skill sets the values in the stores of section 4. A test checks that `.env.example` and the schema (Go: the struct) list the same names.

## 9. Rotating a key

When a key may have leaked, someone with access leaves, or on the service's schedule. New key first, revoke last: no downtime, and the leak stops for good.

1. Make a new key in the service's dashboard. Keep the old one working.
2. Set it everywhere it lives, test first, then production: `.env.local`, `npx wrangler secret put NAME --env <env>`, `gh secret set NAME --env <env>`. A Go service: the git-ignored `.env.<env>.local`, then `push-secrets.mjs --cloud-run --env <env>` (a new Secret Manager version).
3. Deploy test and check it works. The person deploys production.
4. Revoke the old key in the dashboard.
5. Write the date and reason in `docs/decisions.md`, never the value.

A leaked production key is a 🛑 blocker through the `ask` skill; the person does steps 1, 2 and 4 for production.

## 10. Onboarding a new teammate

1. Give them the GitHub repo and each service's test accounts (`docs/stack.md`; a Go service: Google Cloud and Neon). Production only if the person decides.
2. They clone, install, and copy `.env.example` to `.env.local`.
3. They run the `secrets` skill, which lists each variable and where to get it.
4. They start the app; a missing variable fails with its name.
5. They read `AGENTS.md` and `docs/state.md`.

## 11. How agents get a value from the person

- **Only through the `secrets` skill's checklist, never in chat.** The agent names the variable, where to get it, and which file or command takes it; the person types the value into that file or a hiding prompt. A value in chat sits in the log, outside every store.
- Each step uses the `ask` skill's "Setup step for you" format: numbered steps, the exact link, the exact text to copy, what success looks like, how long it takes.
- If the person pastes a value in chat anyway, the agent says so, doesn't repeat it, and asks them to rotate that key (rule 9). On Full it lists the rotation as a "Setup step for you" in the FYI and carries on.
