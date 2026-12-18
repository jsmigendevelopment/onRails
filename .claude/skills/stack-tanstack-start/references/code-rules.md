# Code rules: what fails the build, and how to make an exception

The stack pack's "Code rules and checks" section sends you here when you diagnose a lint or check result, or change a code rule. Never weaken a rule to get green: fix the code, or make an exception the way below.

**What fails the build, and where:**

| Rule | Check | Where |
|---|---|---|
| No floating or misused promises; exhaustive `switch` over a union | typescript-eslint `recommendedTypeChecked` with `projectService`, plus `switch-exhaustiveness-check` | `eslint.config.js` |
| No `any`, `as unknown as`, `@ts-ignore`; `@ts-expect-error` needs ` -- <reason> (#n)` | `no-explicit-any`, `no-restricted-syntax`, `ban-ts-comment` (`descriptionFormat`) | `eslint.config.js` |
| `eslint-disable` needs ` -- <reason> (#n)` | `@eslint-community/eslint-comments/require-description`, `local/exception-needs-issue` | `eslint-rules.js` |
| No `console` except `src/lib/logger.ts` (scripts and build configs may print) | `no-console` | the logger: one JSON line, secrets masked by key |
| No bare TODO, FIXME, XXX or HACK: `TODO(#12): ...` | `local/todo-needs-issue` | `eslint-rules.js` |
| Files fail at 500 lines (warn at 300), skipping blanks and comments; functions warn past 60 lines, complexity past 15 | `max-lines`, `size/max-lines-soft`, `max-lines-per-function`, `complexity` | tests skip the function length |
| No empty catch; no unused catch binding | `no-empty`, `no-unused-vars` with `caughtErrors: all` | |
| kebab-case files and folders (routes keep TanStack's `__root`, `$id`, `_`); no `../../` (use `@/`); sorted imports; no `index.ts` barrel | `check-file`, `no-restricted-imports`, `simple-import-sort` | scripts may use relative paths: Node has no `@/` |
| Tokens only: no arbitrary Tailwind value, palette colour class or raw colour literal | `better-tailwindcss/no-restricted-classes`, `no-restricted-syntax` | token files: `src/styles.css`, `src/lib/site.ts`, `src/lib/plain-page.ts`; shadcn primitives in `src/components/ui` keep their classes |
| Module boundaries | `eslint-plugin-boundaries` | `eslint.config.js` |
| Type-safe links: no raw internal `<a href="/...">`, no `to` built from a template or `+`, no `navigate('/path')` | `no-restricted-syntax` (`routing` in `eslint.config.js`) | `<Link to="/notes/$noteId" params={{ noteId }}>`; external and `#` links are fine; `reloadDocument` for a full load |
| A Zustand store (`src/stores/`, `src/modules/*/stores/`, `*-store.ts`) imports no Query, module hooks, server code or wire types | `no-restricted-imports` | server data lives in TanStack Query only |
| A route's `ssr` other than the default says why in a comment above it; `ssr: true` is never written | `local/ssr-needs-reason` | `eslint-rules.js`; the rules' tests are `scripts/lint/lint-rules.test.ts` |
| Unused files, exports, dependencies | knip | `knip.jsonc`, in `pnpm check` |
| Duplicated code over 3% of lines (60 tokens, tests ignored) | jscpd | `.jscpd.json`, `pnpm dupes`, in `pnpm check` |
| A migration drops or renames a column or table, adds NOT NULL without a default, or stores money in a float | `scripts/check-migrations.ts` | in `pnpm check`; it replays all migrations, so a Drizzle SQLite table rebuild that loses a column is caught |
| Known-bad TypeScript and React patterns | Semgrep `p/typescript` and `p/react`, free, no account | `pnpm check:merge` (a local `semgrep`, else Docker) |
| A pull request says `Closes #<n>` (or Fixes, Resolves) from a `feat|fix|chore/<n>-name` branch | `scripts/pr/rules.ts` | `pnpm pr:rules <n>`; `no-issue` label skips it, Dependabot is exempt |
| Under 1,000 changed lines, lockfiles, generated files and test fixtures not counted | the kit's `pr-size.mjs` (`coordinate`) | `pnpm pr:rules <n>`; the `size-exception` label and a `Size exception: <reason>` line in the description |
| Pages don't change by accident | Playwright `toHaveScreenshot`, every route, both themes, desktop and phone | `pnpm test:visual --docker`, in `pnpm check:merge` |

**Making an exception.** Only when the rule is truly wrong for this line: a comment on the same line or the line above, with the reason and an issue that tracks removing it. The reviewer flags every one.

```ts
// eslint-disable-next-line no-console -- the build prints its own summary (#42)
// @ts-expect-error -- the SDK's type is wrong until v3 (#42)
// TODO(#42): page the list once there are more than 100
```

A migration the person agreed may drop or rename (nothing to keep yet) carries `-- migration-lint-allow <rule>: <reason> (#42)` in its SQL. Never add a file to `knip.jsonc` or `.jscpd.json` ignores to silence a finding: delete the unused code, or extract the duplicate.
