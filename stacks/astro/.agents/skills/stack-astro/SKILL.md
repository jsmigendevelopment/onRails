---
name: stack-astro
description: Apply and verify the onRails Astro pack for a static content site on Cloudflare Workers.
---

# Astro stack pack

In slice 0, apply `npx onrails add astro` using an onRails kit that lists Astro in `npx onrails add --list`. Read the scaffold's `README.md` for the content schema, theme setup and check commands.

Keep authoring in typed Markdown and MDX through pull requests. Offer the optional Keystatic recipe only if the editor needs a visual UI. Record local checks in `docs/stack.md` as `ci = "local"`. Run `pnpm check:merge` on the exact head before review. Use `pnpm deploy:test` once the project's separate preview hostname is protected by Cloudflare Access.
