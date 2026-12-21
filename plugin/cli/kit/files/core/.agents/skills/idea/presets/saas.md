# Preset: SaaS

## Preloaded (confirm, don't ask)

- **Add-ons:** Clerk auth, Stripe (subscriptions with Checkout and the customer portal), Resend email, Sentry, Cloudflare Web Analytics (a TypeScript backend on Workers; a Go backend moves the server-side ones into the Go service, see `stacks/tanstack-start-addons/README.md`).
- **Floor answers:** sign-up with email or Google and password reset, both through Clerk; people can delete their account and data; billing through the Stripe portal; cookie-free analytics; WCAG 2.2 AA.
- **Slices almost every SaaS needs:** sign-up and sign-in, the core feature, plans and checkout, settings and account deletion.
- **Risk:** billing, auth and personal data are the risky lane.

## Still ask

- Pricing model: free tier, trial, per seat or flat. Ask it first and open: it's money.
- Teams or solo accounts (Clerk organisations change the data model).
- What the free tier can and can't do.
- Which emails go out (welcome, receipts, usage alerts).
