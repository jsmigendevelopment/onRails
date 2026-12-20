# shadcn/ui: agent setup recipe

Last checked: 2026-11-23. Rules every recipe shares: [`README.md`](README.md). No keys, so no provider file.

**The TanStack Start pack already has shadcn/ui set up** (`components.json`: style `new-york`, Radix, Lucide icons, CSS variables in `src/styles.css`). Use this recipe for an app not made from a pack, or to offer shadcn's agent tools.

**Where to stop.** shadcn already set up and no agent tools wanted? Read to "Follow-up notes for the pack", then stop. A new app, or a yes to the agent tools: read on.

## Ask first

- `components.json` exists? shadcn is set up: add components, never rerun `init`. The style is fixed at `init`. `[V]`
- New app: which component library? `init` defaults to Base UI (`--base base`, preset `base-nova`); the pack uses Radix (`--base radix`). Recommend Radix, to match the pack and its lint rules.
- Offer the agent tools in plain words: *"shadcn makes a guide for me (a skill) and a way for me to search and add its components (an MCP server). Install them? (Recommended: the MCP server, yes.)"*

## Verify

- `pnpm dlx shadcn@4.23.0 info` reports the framework, Tailwind v4, the base and the aliases.
- The component imports from `@/components/ui/<name>`; `pnpm check` passes.
- MCP server: `/mcp` shows `shadcn` connected.

## Kit rules on top

- Pinned, through pnpm. New app, Radix:

  ```sh
  pnpm dlx shadcn@4.23.0 init -t start --base radix
  pnpm dlx shadcn@4.23.0 add button
  ```

- **Pack app: add components the pack's way** (`stack-tanstack-start`, "adding a shadcn/ui component"), then `pnpm check`: lint holds the design tokens and import rules.
- **Third-party registries are code from strangers.** Add one only when the person names it. Review every file it adds; check each new npm dependency with the `dependencies` skill.
- Components use the app's design tokens. A new colour, radius or font size is the person's call.

## Follow-up notes for the pack

- No drift: `new-york` is still a valid style, Radix a supported base. The Base UI default (`base-nova`) only matters for new apps.

## The vendor's steps, reviewed

- New project: `npx shadcn@latest init -t start` (`-t`: `next`, `start`, `vite`, `react-router`, `laravel`, `astro`; the issue's `-t <framework>`). Existing TanStack Start app: `npx shadcn@latest init`. Both need Tailwind and the `@/*` alias first. `[V]`
- Add a component: `npx shadcn@latest add button`. `[V]`
- MCP server: `npx shadcn@latest mcp init --client claude` writes `.mcp.json` with `npx shadcn@latest mcp`. Codex: the entry goes in `~/.codex/config.toml` by hand. `[V]`
- Registries: `components.json` under `registries`; the MCP server browses and installs from them. `[V]`
- Skill: `npx skills add shadcn/ui` (vercel-labs' `skills` installer). It runs `shadcn info --json` each time to read the project. `[V]`

## Kit rules for the agent tools

- **MCP server, on a yes, pinned:** `claude mcp add --scope project shadcn -- pnpm dlx shadcn@4.23.0 mcp`. Not `@latest`: the server would change under the app. `.mcp.json` is an agent-rules file: its pull request is `needs-human`.
- **Skill, on a yes, at user scope:** `npx skills add shadcn/ui --global`. Never into the repo's `.agents/skills`.

## Sources

- `shadcn-ui/ui`, commit `055aa6b` (2026-11-23): `apps/v4/content/docs/installation/tanstack.mdx`, `(root)/mcp.mdx`, `(root)/skills.mdx`, `(root)/components-json.mdx`, `apps/v4/public/schema.json`, `packages/shadcn/src/commands/init.ts`.
- npm, 2026-11-23: `shadcn` 4.23.0 (MIT, published 2026-10-27, Node >=20.18.1).
- ui.shadcn.com wasn't reached. `[U]` whether the site matches the repo. `[U]` the pinned `mcp` form: the docs show only `@latest`.
