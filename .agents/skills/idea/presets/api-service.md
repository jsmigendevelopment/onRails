# Preset: API service

## Preloaded (confirm, don't ask)

- **Add-ons:** Sentry; Cloudflare Queues for slow work (a TypeScript backend on Workers; a Go backend moves the server-side ones into the Go service, see `stacks/tanstack-start-addons/README.md`).
- **Floor answers:** API keys per client, stored hashed; rate limits per key; versioned API (`/v1`); OpenAPI docs; one error format; no personal data in logs.
- **Common slices:** issue a key, the core endpoint, usage limits, health check and status.
- **Skip:** UI slices, unless there's a small admin page.

## Still ask

- Who calls it, and how many calls a day.
- Whether it calls an AI model (cost per call, timeouts, retries).
- What it charges, if anything. Ask this open first.
