# Preset: Marketplace

**For:** two sides of users, with payments between them.

## Preloaded (confirm, don't ask)

- **Add-ons:** Clerk auth, Stripe Connect (seller payouts), R2 uploads (listings, photos), Resend email, Sentry, Cloudflare Web Analytics, Turnstile (a TypeScript backend on Workers; with a Go backend the server-side ones move into the Go service, see `stacks/tanstack-start-addons/README.md`).
- **Floor answers:** both sides sign up; reporting and blocking users; refunds and disputes through Stripe; people can delete their account and data; WCAG 2.2 AA.
- **Common slices:** sign-up per side, create a listing, browse and search, checkout, payouts, messaging or reviews.
- **Risk:** payments, payouts, uploads and user-to-user content are the risky lane.

## Still ask

- Fee model: commission, listing fee or subscription. Ask it first and open.
- Which side comes first, and how you'll get them (the cold-start plan shapes the MVP).
- Whether the two sides talk directly, and how you'll moderate it.
