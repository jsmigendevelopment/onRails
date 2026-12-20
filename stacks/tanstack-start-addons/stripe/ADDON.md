# stripe

Subscriptions with Stripe: hosted Checkout, the hosted customer portal, and a signed, idempotent webhook that keeps a `billing` module's table in step with Stripe. Test mode only, unless the person explicitly allows live mode.

| | |
|---|---|
| **Choose it when** | the app charges a recurring price and you want Stripe to hold every card detail, invoice and tax rule |
| **Alternatives** | Lemon Squeezy or Paddle (merchant of record: they handle VAT and sales tax, for a higher fee); Stripe Payment Links (no code, no webhook, the app can't tell who paid) |
| **Env vars** | `STRIPE_SECRET_KEY` (secret), `STRIPE_WEBHOOK_SECRET` (secret), `STRIPE_PRICE_ID`, `STRIPE_ALLOW_LIVE` (only the person sets it, only in production) |
| **Packages** | `stripe@23.1.0` |
| **With a Go backend** | TypeScript backend only: it writes billing server code into the web pack's Worker. On a Go backend, billing goes in the Go service; no Go add-on exists yet: file one when an app needs it |
| **Issue** | `Skills: build, web-security` · lane `risky` (money, a public webhook, a new data processor). `pr-security` applies, and the human gate below Full (on Full, an extra review instead). Going live is a separate issue the person approves. |
| **Vendor setup** | Stripe's CLI, agent plugin and implementation planner, the kit's way: `.agents/skills/secrets/setup/stripe.md`. Keys: `.agents/skills/secrets/providers/stripe.md` |

## What it adds

`src/modules/billing/`, layered like `notes`:

- `schemas.ts`, `types.ts`: inputs are strict empty objects (price from config, customer from the session), so a `priceId` or `customerId` in a body is a validation error. `BillingDto` carries no Stripe ids.
- `server/billing.table.ts`: `billing_customers` (owner → Stripe customer, subscription status, period end, `last_event_at`) and `billing_events` (Stripe event ids already handled).
- `server/billing.repository.ts` with `.memory.ts` and `.drizzle.ts`: `linkCustomer` keeps the first link. `applySubscription` applies only an event at least as new as the last (`WHERE last_event_at <= ?`), so out-of-order webhooks can't roll state back. `recordEvent` and `hasEvent` dedupe.
- `server/billing.payments.ts`: the payments port. `billing.payments.stripe.ts`, the Stripe adapter: fetch HTTP client and Web Crypto, `constructEventAsync` on the raw body, idempotency key `customer/<owner>` on customer creation, and `stripeKeyAllowed` (only `sk_test_`/`rk_test_` keys unless live mode is allowed). `billing.payments.memory.ts`: the fake.
- `server/billing.service.ts`: `status`, `checkout` (refuses a second subscription), `portal` (own customer only; anyone else gets `not_found`) and `webhook` (verify, skip a duplicate, apply, then record).
- `server/billing.controller.ts`: the envelope for the three server functions. `server/billing.http.ts`: the webhook's HTTP controller. It checks the signature header and size before reading the body, reads at most 256 KiB without trusting `Content-Length` (the pack's request guards cap only server functions and `/api/v1`), and answers 400 bad signature, 413 too large, 503 billing off, 500 storage error (so Stripe retries), else 200.
- `server/billing.functions.ts`, `hooks/use-billing.ts`, `ui/views/billing-view.tsx`: the page.
- Tests: service (off without keys, one customer per user, no double subscription, owner-scoped portal, forged signature changes nothing, redelivery is a duplicate, older event never wins), Stripe adapter with the **real SDK's** signature check (valid, tampered body, wrong secret, stale timestamp, garbage) and the key guard, webhook route (body unread without a signature, 413 for a declared or chunked oversize body, status mapping), controller (rejects smuggled ids), repository contract against memory **and local D1**.

`src/routes/billing.tsx` (the page) and `src/routes/api/stripe/webhook.ts` (a server route: it needs the raw body and real status codes, which a server function can't give).

With no keys: the app builds, tests pass, the page says "Billing isn't set up yet" and shows no buttons, server functions return `unavailable`, the webhook answers 503.

## Apply

1. Copy `files/` into the project root. The CLI does this step: `npx onrails add tanstack-start/stripe`.
2. Install: `pnpm add stripe@23.1.0`.
3. `src/env.d.ts`: inside `interface Env`, add:
   ```ts
   STRIPE_SECRET_KEY?: string
   STRIPE_WEBHOOK_SECRET?: string
   STRIPE_PRICE_ID?: string
   STRIPE_ALLOW_LIVE?: string
   ```
4. `src/server/composition.ts`: add the imports and the factories.
   ```ts
   import { getRequestUrl } from '@tanstack/react-start/server'
   import { stripeKeyAllowed, stripePayments } from '@/modules/billing/server/billing.payments.stripe'
   import { billingController } from '@/modules/billing/server/billing.controller'
   import { billingWebhook as webhookHandler } from '@/modules/billing/server/billing.http'
   import { drizzleBillingRepository } from '@/modules/billing/server/billing.repository.drizzle'
   import { createBillingService } from '@/modules/billing/server/billing.service'
   ```
   ```ts
   /** Stripe only when all three are set, and in test mode unless live mode is explicitly allowed. */
   function stripeConfig() {
     const secretKey = env.STRIPE_SECRET_KEY
     const webhookSecret = env.STRIPE_WEBHOOK_SECRET
     const priceId = env.STRIPE_PRICE_ID
     if (!secretKey || !webhookSecret || !priceId) return null
     if (!stripeKeyAllowed(secretKey, env.STRIPE_ALLOW_LIVE === 'true')) return null
     return { secretKey, webhookSecret, priceId }
   }

   function billingService() {
     const stripe = stripeConfig()
     return createBillingService({
       repo: drizzleBillingRepository(createDb(env.DB)),
       payments: stripe ? stripePayments(stripe) : null,
       priceId: stripe?.priceId ?? null,
       appUrl: getRequestUrl().origin,
       now: Date.now,
     })
   }

   export const billingApi = () => billingController(billingService())
   export const billingWebhook = () => webhookHandler(billingService())
   ```
5. `eslint.config.js`: keep the SDK out of services, and the payments and HTTP files away from the UI. Add `'stripe',` to `notInServices` and two rows to `files`, before the `client` row:
   ```js
   { category: 'adapter', pattern: 'src/modules/*/server/*.payments.stripe.ts' },
   { category: 'server-internal', pattern: 'src/modules/*/server/*.{payments,http}*.ts' },
   ```
6. `.env.example`: add the names, with no values.
   ```sh
   # Stripe, test mode (dashboard.stripe.com > Developers). Empty means billing is off and hidden.
   # A live key (sk_live_) is refused unless STRIPE_ALLOW_LIVE=true, which only the person sets, in production.
   STRIPE_SECRET_KEY=
   STRIPE_WEBHOOK_SECRET=
   STRIPE_PRICE_ID=
   STRIPE_ALLOW_LIVE=
   ```
7. `pnpm db:generate --name billing`, read the SQL (two tables and a unique index on `customer_id`), then `pnpm db:migrate:local`.
8. `src/lib/open-paths.ts`: the webhook checks its own signature, so a protected test site (password gate or Cloudflare Access) must let Stripe reach it. Set `OPEN_PATHS` to `['/api/stripe/webhook']`, update the expectation in `src/lib/site-gate.test.ts` ("keeps only the listed paths open, and ships with none") to that list, and on Cloudflare Access add the same path as a public path of its Access application (setup-cloudflare prints this when they differ). Before launch ("Coming soon") production's webhook answers 503 and Stripe retries; live mode comes after launch anyway.
9. `pnpm build` once, so the router regenerates `src/routeTree.gen.ts` with `/billing` and `/api/stripe/webhook`; otherwise `pnpm typecheck` fails on the new routes. Optionally add a `/billing` link to `src/components/site-header.tsx`.
10. Sort imports and format this add-on's files, only its files. Make the Worker's types first: `worker-configuration.d.ts` is git-ignored, so a fresh copy has none until a lint or typecheck runs, and without it the typed rules' fixes misread the code (they drop needed type assertions and typecheck fails).
    ```sh
    pnpm cf-typegen &&
    pnpm exec eslint --fix src/modules/billing src/routes/api/stripe/webhook.ts src/routes/billing.tsx src/env.d.ts src/server/composition.ts src/lib/open-paths.ts src/lib/site-gate.test.ts src/components/site-header.tsx eslint.config.js &&
    pnpm exec prettier --write src/modules/billing src/routes/api/stripe/webhook.ts src/routes/billing.tsx src/env.d.ts src/server/composition.ts src/lib/open-paths.ts src/lib/site-gate.test.ts src/components/site-header.tsx eslint.config.js
    ```
    The `&&` stops the step if the types can't be made. Never `eslint --fix .` here: a whole-project fix can rewrite files this add-on never touched.
11. `pnpm check`.
12. The person, in Stripe **test mode**: creates a product with a recurring price (id → `STRIPE_PRICE_ID`), turns on the customer portal (Settings > Billing > Customer portal), and adds a webhook endpoint `https://<test host>/api/stripe/webhook` for `customer.subscription.created`, `.updated`, `.deleted`, `.paused` and `.resumed` (signing secret → `STRIPE_WEBHOOK_SECRET`). Secrets go per environment with `pnpm exec wrangler secret put STRIPE_SECRET_KEY --env test` (and the others), or the secrets skill. Live keys, the live webhook and `STRIPE_ALLOW_LIVE=true` are the person's own production step.

Never use the original Stripe IDs from a request, never trust the success URL as proof of payment (only the webhook changes `status`), and gate paid features on `status` from `getBilling`, server-side.

## Verify

- `pnpm test`: 24 billing tests.
- Locally, test keys in `.dev.vars`, Stripe CLI: `stripe listen --forward-to localhost:3000/api/stripe/webhook` (its `whsec_` is `STRIPE_WEBHOOK_SECRET`). On `/billing`, sign in, Subscribe, pay with `4242 4242 4242 4242`: the page shows Active and "Manage billing" opens the portal. `stripe events resend <evt_id>` answers `duplicate`.
- Boundary rules, by deliberate violation: `import Stripe from 'stripe'` in the service, the service importing `billing.payments.stripe`, and the view importing `billing.http` each fail `pnpm lint`.

Checked locally on the built Worker (`pnpm preview`, local D1, no network): no keys, `POST /api/stripe/webhook` gave 400 without a signature and 503 with one, and `/billing` rendered. Test config, payloads signed by the real SDK: new event 200 `processed`; same event 200 `duplicate`; older event 200 with `active` kept; wrong secret 400. `billing_customers` ended `active` with the right period end. The Worker bundle grows about 617 KB raw (92 KB gzip); the browser bundle has no SDK.

## Not verified here

Calls to Stripe's API (customer, Checkout and portal creation) and real Stripe deliveries (no network to Stripe). The adapter's request shapes follow the `stripe@23.1.0` types (API version `2026-10-28`), and typecheck passes.

## Gotcha

Don't name a server file `*.client.*`: TanStack Start's import protection denies `**/*.client.*` in the server build, so the port is `billing.payments.ts`, not `billing.client.ts`.
