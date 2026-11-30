<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/banner-dark.svg">
  <img src="assets/banner.svg" alt="onRails: put your AI on rails. A train passes Pitch, Grill, Slice and Ship at golden hour. By Jay Smigen, JS Dev." width="960">
</picture>

[![Status: beta](https://img.shields.io/badge/status-beta-b45309?style=flat-square)](CHANGELOG.md) Early and actively changing. Expect rough edges, especially on first setup. Upgrading? See the [upgrade guide](guide/upgrading.md) and the [0.9.0 release notes](docs/release-notes/0.9.0.md).

**onRails** turns an idea into small changes that fresh agents test and review. Claude Code and Codex read the same rules in your repo. You choose when the app goes public.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/figures/onrails-checks-dark.svg">
  <img src="assets/figures/onrails-checks-light.svg" alt="The owner’s project rules guide a plan. A builder takes one issue. An independent reviewer sends it back for a fix or passes the commit to the test site. The owner decides when to release." width="460">
</picture>

## ⚡ Install

Use Node 22 or newer with Claude Code or Codex. Run these two commands in a terminal to install for your Claude Code account.

```bash
claude plugin marketplace add jsmigendevelopment/onRails
claude plugin install core@onrails --scope user
```

Start a new Claude Code session. For other setups, see [Codex](#codex) or [npm](#from-npm).

## 💬 The four commands

| Claude Code · Codex | When to use it | What happens |
|---|---|---|
| [`/idea`](.agents/skills/idea/SKILL.md) · `$idea` | Start a new app | Turn a pitch into decisions, screens, a plan and issues. |
| [`/join`](.agents/skills/join/SKILL.md) · `$join` | Set up an existing repo | Map and run the repo, learn its conventions and write them down. |
| [`/back`](.agents/skills/back/SKILL.md) · `$back` | Start or resume work | See what changed, what is blocked and what to do next. |
| [`/afk`](.agents/skills/afk/SKILL.md) · `$afk` | Step away | Check usage and safety, then work eligible issues up to the agreed stops. |

Type `/update` (`$update`) to refresh onRails. To run one of the other 27 skills yourself, see the [cheat sheet](guide/cheat-sheet.md#-advanced-run-one-step-yourself).

[![npm package version](https://img.shields.io/npm/v/onrails?style=flat-square&color=a63407)](https://www.npmjs.com/package/onrails)
[![Works with Claude Code](https://img.shields.io/badge/works%20with-Claude%20Code-7c3aed?style=flat-square)](#-install)
[![Works with Codex](https://img.shields.io/badge/works%20with-Codex-2563eb?style=flat-square)](#codex)
[![MIT licence](https://img.shields.io/badge/licence-MIT-55566b?style=flat-square)](LICENSE)

[Install](#-install) · [Commands](#-the-four-commands) · [Defaults](#-opinionated-defaults) · [A run](#-what-a-run-looks-like) · [Guardrails](#-guardrails) · [Stacks](#-stacks-and-add-ons) · [Existing repo](#-add-it-to-a-repo-you-already-have) · [Cheat sheet](guide/cheat-sheet.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/figures/onrails-build-loop-dark.svg">
  <img src="assets/figures/onrails-build-loop-light.svg" alt="A pitch leads to product questions, screens and tech choices. The plan has Works, Real and Ready passes. Each issue in the current pass goes through build and review. Fixes repeat review. Passing changes reach test. The owner controls release." width="460">
</picture>

## More install options

### Install as a plugin

In Claude Code, check the account install with `claude plugin list`. Look for `core@onrails` at `user` scope.

Already in Claude Code? Run `/plugin marketplace add jsmigendevelopment/onRails`, then `/plugin install core@onrails`. Pick **user** when it asks for a scope, then run `/reload-plugins`. User scope works in any folder. Project and local scope work in that folder only.

The first time you use a command in a folder, it asks to install the kit there. The plugin includes the kit and keeps your files. If another plugin or command uses the same name, use the prefix, as in `/or:idea`.

### Codex

Run these two commands in a terminal:

```bash
codex plugin marketplace add jsmigendevelopment/onRails
codex plugin add or@onrails
```

Then type `$idea` or `$join`.

- **Update the plugin, and the rest of onRails.** Type `/update` (Codex: `$update`), or run `npx onrails@latest update --all` in a terminal. It updates the plugin, your global entry skills and the project's kit, then runs `doctor`. Then run `/reload-plugins`. By hand, it's `claude plugin marketplace update onrails`, then `claude plugin update core@onrails`; in Codex, `codex plugin marketplace upgrade onrails`.
- **Marketplace 'onrails' not found?** The marketplace was added in a project. Run both install commands again for your account.
- **The project's copy wins.** Once you install the kit in a folder, commands use that project's skills. Cloud sessions also use the repo's skills since they don't load personal plugins.
- **The plugin works without npm.** Its CLI includes the rules and skills. Stack packs come from a clone or from GitHub at slice 0.

### From npm

Run this in your project folder:

```bash
npx onrails init
```

It installs the rules and skills, keeps your files and offers to open Claude Code or Codex with `/idea` (or `/join` if the folder already has code).

| CLI command | What it does |
|---|---|
| `init [dir]` | Installs the kit, keeps your files and offers to start a session there. |
| `update [dir] --dry-run` | Updates the kit and keeps files you changed. `--dry-run` shows the plan first. |
| `update --all` | Brings everything to the latest: the plugin, your global entry skills and the project's kit, then `doctor`. The `/update` command runs it for you. |
| `doctor --fix` | Checks tools, sign-ins and env var names. Runs each offered fix after you type `y`. |
| `profile init` | Saves things like your GitHub owner, naming style and models in your profile. |
| `add <pack>` · `add <pack>/<add-on>` | Copies a stack pack or add-on into your project. `add --list` shows the packs. |

[CLI reference](cli/README.md) · [Release steps for maintainers](RELEASING.md)

## 🤔 What it is, and why

An agent can add items to a shared list and miss what a guest can see. onRails puts that decision on the issue, gives a builder a check to run and sends the change to a fresh reviewer.

| In the repo | What it does |
|---|---|
| [`AGENTS.md`](AGENTS.md) | 17 standing rules, the code rules and when to ask the owner in this checkout. |
| Skills | Give agents steps for jobs like planning, building and reviewing. |
| Guardrails | Run local checks, enforce code rules and block unsafe git commands. |

onRails includes 17 standing rules, 32 skills, 33 eval scenarios and 5 always-stop actions. Read about the kit's [principles](guide/principles.md) and [evidence](guide/evidence.md).

Jay Smigen uses onRails to build [Build Log](https://jsmigen.dev/blog/) and [Tranquiliti](https://tranquiliti.app).

## 🧰 Opinionated defaults

- **Stack.** TanStack Start on Cloudflare, Clerk for sign-in, shadcn/ui, Drizzle and pnpm. See [Stacks](#-stacks-and-add-ons).
- **Writing.** Plain words and short sentences at about an eighth-grade reading level.
- **Routing.** A model and effort for each job. See [Model routing](#-model-routing).
- **Review.** A fresh agent reads the diff. A commit of the branch's own needs a fresh review. A clean merge of main into a reviewed head carries the review, and checks run again on the new head.

Run `npx onrails profile init` to set your defaults in `~/.onrails/profile.toml`. New projects get a copy as `docs/profile.toml`.

| Section | What it sets |
|---|---|
| `[me]` | Name, naming style and text or voice input. Your voice glossary stays in `~/.onrails/`. |
| `[web]` | Framework, UI kit, database, sign-in, hosting and tools to skip. |
| `[defaults]` | Package manager, risk, automation, grill mode, visibility and licence. |
| `[design]` | Theme, spacing and voice. |
| `[routing]` | Models by tier and role, and when to ask for the strongest one. |

On every level below Full, the grill shows each pick for you to confirm. On Full, nothing waits. The agent records each pick and sends an FYI. What you say in a session takes priority.

Edit project rules and skills in place. `npx onrails update` keeps your edits and puts the kit's new copy beside yours. Layered settings are planned in [#124](https://github.com/jsmigendevelopment/onRails/issues/124).

## 🔁 What a run looks like

Plan around one thing someone can try end to end. For a shared list, add an item, reload and check that it is still there. Each step saves to files so `/back` can pick it up.

| Step | What happens | Saved to `docs/` |
|---|---|---|
| Pitch and product grill | Describe the idea. Pick what the first release must do well and record the choices that shape it. | `vision.md`, `features.md`, `decisions.md` |
| Screens | Try rough layouts, then a clickable design in both themes. Below Full, approve the screens before tech. On Full, the agent records its pick and sends the prototype. | `wireframes/index.html`, `design.md` |
| Tech | Choose the stack, data, access, test setup and risk dial. | `stack.md`, `architecture.md`, `security-policy.md` |
| Plan and issues | Outline three passes. Plan the current pass in detail. Give each step a ticket with something to try, acceptance checks, scope, dependencies and a review lane. | `pyramid.md`, `design.md` and tickets in GitHub |
| Build and review | Say "start the loop". A fresh agent takes one issue and writes a failing test before the fix. The local gate and fresh reviewers check the exact commit. A failed check sends it back. | `state.md` |
| Test and release | Merge the checked commit to the test site and smoke-test the main flow. File feedback as issues. You decide when to go live. | `state.md` |

After two rejected rounds (three for a complex issue), below Full the issue is parked and you're asked. On Full, nothing waits: one more round one step up if the builder has an escalation step left, then the issue is split into smaller ones, with an FYI.

On the default stack, you choose how to protect the test site. Production starts on a “Coming soon” page.

### How the build is sliced: the tracer-bullet pyramid

A tracer bullet is a thin step through the screen, logic and data. Slice 0 gets the app running with local checks and a test site.

- **Works** makes every slice tryable.
- **Real** deepens the core.
- **Ready** polishes the core and checks readiness for release.

One issue delivers one tryable step. A fresh audit and a chance to try the app inform the next pass. The owner decides when to launch. After the MVP, each new layer adds thin slices and revisits the core.

A step is a vertically sliced user story. A pass or layer is an iteration. The pass gate is the review, retro and backlog refinement in one. [The research behind it](research/agile-flow.md)

[The `pyramid` skill](.agents/skills/pyramid/SKILL.md)

## 🔒 Guardrails

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/figures/onrails-review-lanes-dark.svg">
  <img src="assets/figures/onrails-review-lanes-light.svg" alt="Every lane starts with local checks and fresh code review. Normal adds a preview test. Risky also adds a security reviewer. A failed sign-in check sends a fix through local checks again. An always-stop action needs the owner in every lane." width="460">
</picture>

### Checks before merge

An issue's **lane** sets the checks before merge.

| Lane | Checks before merge | When |
|---|---|---|
| **tiny** | local gate · code review | Copy, styling, config. No logic. |
| **normal** | local gate · code review · QA on the preview | Most issues |
| **risky** | Normal · security review · you, unless you chose Full automation | Auth, secrets, personal data, money, migrations, new dependencies |

The reviewer reads the diff, looks for weaker tests and names the commit to merge. A commit of the branch's own needs a fresh review. A clean merge of main into a reviewed head carries the review, and checks run again on the new head.

### Two dials

**The risk dial** is how careful each merge is. **The automation level** is how much agents do without you. Below Full, when they disagree, the more careful one wins. On Full, a careful dial adds reviews, never you (#103).

| Risk dial | Who merges | Pick it when |
|---|---|---|
| 🟢 **Move fast** | Agents, after the checks pass | Side project, no real users yet |
| 🟡 **Careful** | Agents. Below Full, you read schema and API changes first; on Full, an extra review. | Real users or real money |
| 🔴 **Strict** | You approve every merge (below Full; on Full, an extra review and a security review) | Bank, health, anything regulated |

| Automation level | Agents do | You do |
|---|---|---|
| **Recommended** | Run the loop. Build, review and merge tiny and normal changes. Deploy to test. | Approve risky and schema changes, answer decisions, try it |
| **Full** | Everything, risky too, plus overnight | Answer blockers |
| **Hands-on** | Plan, write issues, build one issue when asked | Open and merge every pull request |
| **Custom** | Whatever you set each switch to | |

Change it any time with `/automation`. → [Pings, the board and automation](guide/staying-in-the-loop.md)

### The always-stop list

At every risk and automation level, the agent stops and asks before:

- deleting or migrating real data
- touching production settings, secrets or `.env` files
- deploying to production or making the app public
- spending money or signing up for a paid service
- stopping or restarting a running strongest-tier job on its own call. “Not yet” applies to new work. A direct stop order takes effect at once

### Security reviews

| Check | When | What it does |
|---|---|---|
| [`pr-security`](.agents/skills/pr-security/SKILL.md) | Risky lane | A fresh agent reads the diff against `docs/security-policy.md`: access, input, injection, secrets, data exposure, dependencies, abuse and money. |
| [`qa`](.agents/skills/qa/SKILL.md) | Normal and risky lanes | A fresh agent opens the preview in a real browser. It tries to read and delete another user's data. |
| Secret scan | Every pull request | gitleaks in the local gate (`pnpm check:merge`). |
| Agent-file guard | Every pull request | It covers the agents' own rules and the check files (lint, type, test and budget config, check scripts): the list is in [`full.md`](.agents/skills/automation/references/full.md#the-weakening-review). Below Full, such a change can't merge until you add the `human-approved` label. On Full there's no label: a fresh weakening review decides. |
| Second opinion | Personal data or money | A reviewer from another vendor's model, if you have one. |

### Code rules that fail the build

The rules are in [`AGENTS.md`](AGENTS.md). In the `tanstack-start` pack, tools enforce them, so a review only judges what a tool can't.

| Rule | Checked by |
|---|---|
| No `any`, `@ts-ignore` or `as unknown as`. An exception needs a reason and an issue number. | ESLint |
| No `console`. No TODO without an issue number. No empty catch. | ESLint |
| Files stop at 500 lines and warn at 300. | ESLint |
| One feature can't import another. No barrel `index.ts` files. | ESLint, with a boundary check |
| Design tokens only. No one-off colours or sizes. | ESLint |
| No unused files, exports or dependencies. No copy-pasted code over 3%. | knip, jscpd |
| No migration that drops or renames a column, or stores money in a float. | A migration lint |
| Every pull request closes an issue and stays under 1,000 changed lines, not counting lockfiles, generated files and test fixtures. Over that, it needs the `size-exception` label and a `Size exception: <reason>` line. | A pull request check |
| Pages don't change by accident. | Screenshot tests, every route, both themes |

→ [Code style](guide/code-style.md) · [App conventions](guide/app-conventions.md) · [Testing](guide/testing.md)

### Keys never go through chat

The [`secrets`](.agents/skills/secrets/SKILL.md) skill lists each variable and comes with 17 [provider guides](.agents/skills/secrets/providers/). Enter values in an ignored file or a masked prompt. The setup script reports names only. Rotate any key pasted into chat. [Environments](guide/environments.md)

### Tests that the skills change behaviour

[`evals/`](evals/README.md) contains 33 scenarios. The runner schedules 20 by default and lists 13 opt-in scenarios. It runs the same task in Claude Code with and without onRails. A pass means every check succeeds with the kit and at least one fails without it. The paid run, `npm run evals`, is your own call: you run it by hand when you choose to. The build loop never runs it: it runs only `npm run test:evals` (a fake `claude`, no model) and `node evals/run.mjs --dry-run`. See cost controls and model results in [the evals README](evals/README.md#cost-controls).

### And the rest

| Guardrail | How it works |
|---|---|
| **No force pushes, no pushes to main** | Blocked in the tool: `.claude/settings.json` for Claude Code, `.codex/rules/git-safety.rules` for Codex. Codex rules match only the start of a command, so a `--force` typed after the branch name is left to rule 12 in `AGENTS.md`. |
| **No silent waiting** | A rate-limited or blocked agent tells you what's blocked and when it resets, then keeps doing other work. |
| **A few things at a time** | The loop keeps three issues in flight (one on Hands-on), and finishes one before it starts another. Below Full, claimed work that waits on you counts. On Full it doesn't, so the loop keeps building; if everything left waits on you, you get one list of what each item unblocks. `flow.mjs` prints how many merged, how long one took and the longest gap with no merge. |
| **Every session starts informed** | A hook gives the session the branch, the last commit and `docs/state.md` before you type. Local files only. |
| **Pings at three levels** | 🛑 Blocker: now. ⏳ Decision: batched. ℹ️ FYI: never interrupts. A desktop notification, or your phone if you set `NTFY_TOPIC`. |

## 📦 Stacks and add-ons

The tech grill recommends a stack and shows the options for each part. Keep its picks or swap them. These are the web app defaults.

| Part | Recommended | Or |
|---|---|---|
| Framework | **TanStack Start** (React, TypeScript) | Next.js, React Router, SvelteKit |
| Look and feel | **shadcn/ui** components + **Tailwind** | Mantine, Radix |
| Database | **SQLite** on Cloudflare D1, queried with **Drizzle** | Supabase Postgres, Convex |
| Sign-in | **Clerk** | Supabase Auth, Better Auth |
| Hosting | **Cloudflare Workers** | Netlify |
| Tests | **Vitest** for units, **Playwright** in a real browser | Jest |

**How the server side talks to the app:**
- **The web app** calls typed server functions, so there's no API layer to write by hand.
- **Phones and other clients** get a versioned HTTP API at `/api/v1`, signed in with Clerk tokens.
- **Every input** is checked with Zod schemas, on both paths.

**When a feature needs it, the defaults are TanStack libraries:**
- Query for server data;
- Form;
- Table;
- Charts;
- Markdown;
- Highlight for code;
- Virtual for long lists;
- Hotkeys.

Each one comes with a recipe. Nothing is installed until a feature needs it.

**How the code is laid out:** one folder per feature. A request goes route → service → database, and features can't reach into each other. That's a rule lint enforces, not a stack choice. See [Guardrails](#-guardrails).

A **stack pack** is that stack already working: configs, the folder skeleton, an example module through every layer, and the checks, previews and deploys as scripts the session runs. At slice 0 the agent pulls it into your project. There are 7 packs: 5 ready, 2 stubs.

| Pack | Status | What's in it |
|---|---|---|
| [`tanstack-start`](stacks/tanstack-start/) | Ready | The default web stack on Cloudflare. It runs, tests and builds with no accounts and no keys. Security headers, rate limits, accessibility checks, SEO files, generators and deploys are in from the start. |
| [`monorepo-expo`](stacks/monorepo-expo/) | Ready | One repo for web and mobile: an Expo app for iOS and Android, the web pack in `apps/web`, and one API contract both follow. |
| [`astro`](stacks/astro/) | Ready | A static content site for blogs, marketing pages, portfolios and docs. Astro builds typed Markdown and MDX into HTML, served from Cloudflare Workers, with an RSS feed, a sitemap and swappable design-token themes. |
| [`electron`](stacks/electron/) · [`electron-desktop`](stacks/electron-desktop/PACK.md) | Ready | A Windows and macOS desktop app: separate main, preload and renderer, a sandboxed renderer with no Node, IPC checked with schemas, a strict CSP, and a local gate with Playwright for Electron. Signing and auto-update need your own certificates. `electron-desktop` is the old stub name and only points to `electron`. |
| [`python-fastapi`](stacks/python-fastapi/PACK.md) · [`unity`](stacks/unity/PACK.md) | Stub | Researched and fact-checked in 2026-11. Not built yet. The agent builds the starter in your project from `PACK.md`. |

No pack for your stack? The agent sets up the same things by hand, and offers to save the result as a new pack.

Go has [code style](guide/code-style-go.md) and [app conventions](guide/app-conventions-go.md) guides and no starter pack.

The `tanstack-start` pack has 7 optional **add-ons**. The tech grill offers them as needed. Without keys, the app still builds and the add-on stays off.

| Add-on | Adds | Lane |
|---|---|---|
| [`analytics`](stacks/tanstack-start-addons/analytics/ADDON.md) | Cloudflare Web Analytics | tiny |
| [`sentry`](stacks/tanstack-start-addons/sentry/ADDON.md) | Error reports from the server and the browser | normal |
| [`jobs`](stacks/tanstack-start-addons/jobs/ADDON.md) | Background jobs and schedules | normal |
| [`email-resend`](stacks/tanstack-start-addons/email-resend/ADDON.md) | Sending email through Resend | risky |
| [`stripe`](stacks/tanstack-start-addons/stripe/ADDON.md) | Checkout, the customer portal and a signed webhook, in test mode | risky |
| [`r2-uploads`](stacks/tanstack-start-addons/r2-uploads/ADDON.md) | File uploads to Cloudflare R2, scoped to the owner | risky |
| [`database-supabase`](stacks/tanstack-start-addons/database-supabase/ADDON.md) | A move from D1 to Supabase Postgres | risky |

**The check contract:** every project has the same six commands, whatever the stack: `check`, `lint`, `typecheck`, `test`, `test:e2e`, `build`. The skills, the local gate and the loop call only those.

## 🧠 Model routing

onRails picks a **model tier** and **effort level** for each job. Your profile sets the defaults.

| Role | Default | Does |
|---|---|---|
| **CTO** | Fable 5.2 · high | Research, architecture, the pyramid, writing the issues |
| **Coordinator** | Opus 5.5 · medium | Runs the loop, gates, reviews, security reviews and merges |
| **Builder** | Sonnet 5.5 · medium | Builds most issues. Risky changes and big slices start on Opus. Codex (ChatGPT) is an option outside security work. |

A role's effort is the base. A job's own rule can raise it: a code review never runs below the builder, and a security review runs one step above code review.

**Your profile wins.** Set `cto`, `coordinator` or `builder` in `[routing]`. A person who says "no Fable" sets `cto = "Claude Opus 5.5"` and gets the CTO on Opus.

| Job | Tier · effort | Example model |
|---|---|---|
| The live thread: the one you talk to all day | Everyday · low | Claude Opus 5.5 |
| The loop: the coordinator the live thread starts in the background | Everyday · medium | Claude Opus 5.5 |
| Grill and planning chat | Everyday · medium | Claude Opus 5.5 |
| Wireframes, stage 1: grey-box layout | Everyday · medium | Claude Opus 5.5 |
| **CTO work:** research, the pyramid, schema, API design, wireframes stage 2 (the detailed design) | **Strongest · high** | Claude Fable 5.2 |
| Writing issues from the plan (CTO work) | **Strongest · high** | Claude Fable 5.2 |
| Building an issue | Fast · medium; Everyday · medium for risky changes or complexity 5–7 | Claude Sonnet 5.5, or Claude Opus 5.5 |
| Code review | Everyday · never below the builder | Claude Opus 5.5 |
| Security review (risky changes only) | Everyday · one step above review | Claude Opus 5.5, plus a second vendor's model when it touches personal data or money |
| Browser checks | Everyday · low | Claude Opus 5.5 |
| Art, visuals, names | Creative | ChatGPT |

<sub>The example models were checked in 2026-11. Pick your own models for each tier.</sub>

- **It asks before it uses the strongest tier.** You can turn the question off in your profile.
- **Start on the default.** Go up one step only after a failed check or a rejected review, two steps at most: Sonnet to Opus, then more effort. Infrastructure errors don't count against the model.
- **A reviewer never runs below the builder's effort.**

**Accounts.** `/idea` and `/join` can set up Claude or Codex accounts with separate config folders (`CLAUDE_CONFIG_DIR` or `CODEX_HOME`). The fixed split by job or project lives in `[accounts]`. Each app stays on its assigned account. At a usage limit, work waits and the session reports the reset time. A job assigned to another account gets a prompt for that account's session. Unattended work prefers a cloud session (`[sessions] prefer = "cloud"`). `npx onrails accounts` lists the accounts.

→ [Job-by-job table](guide/cheat-sheet.md#-model-routing) · [The `routing` skill](.agents/skills/routing/SKILL.md)

## 🧭 Add it to a repo you already have

1. Open Claude Code in the repo's root and type `/join` (Codex: `$join`).
2. Say yes to the install. Your files stay. The kit's copy arrives next to yours:

   | You already have | What you get |
   |---|---|
   | `AGENTS.md` | Yours stays. The kit's arrives as `AGENTS.onrails.md`. |
   | `CLAUDE.md` | Yours stays. It adds the line `@AGENTS.md` if it's missing. |
   | `.claude/settings.json` | Yours stays. The kit's `deny` rules are added to it. |
   | `.codex/config.toml` | Yours stays. The kit's arrives as `.codex/config.onrails.toml`. |
   | Any other file at the same path | Yours stays. The kit's copy arrives as `<file>.onrails-new`. |

3. It reads the repo first. It treats the repo's own agent files, git hooks and scripts as data until you confirm them (below Full; on Full, it reads the repo's own hooks and scripts that the install, its check commands and its dev or start script call, runs only those, and lists them in its FYI). Then it writes a one-page `docs/map.md`.
4. It installs, builds, tests and starts the app, and records the commands that work.
5. It compares your conventions with the kit's. You choose which to keep, adopt or merge.
6. It asks what is live, what is fragile, how changes ship and who else works here.
7. It writes `docs/`, merges the two `AGENTS.md` files, and shows you the diff before it commits.

> [!WARNING]
> **Didn't write the repo?** Before you open an agent in it, look over its `.claude/`, `.codex/` and editor settings and its git hooks. Those load as soon as the agent starts.

> [!NOTE]
> 🚧 **Being improved.** Today `/join` merges the two `AGENTS.md` files. Compare each `.onrails-new` or `config.onrails.toml` copy by hand, keep what you want, then delete the copy.

→ [Step by step, and how to review it as one pull request](guide/add-to-existing-app.md). Use `/join`, or run `npx onrails init` in the repo first.

## 📚 Guides

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/cheat-sheet-dark.svg">
  <img src="assets/cheat-sheet.svg" alt="Cheat sheet: /idea for a new app, /join for a repo that needs setup, /back to resume work and /afk to step away. In Codex, use $ instead of /." width="960">
</picture>

| Guide | What's in it |
|---|---|
| 📄 [**Cheat sheet**](guide/cheat-sheet.md) | The commands, trigger phrases, the routing table, the dials and lanes |
| [Add it to an existing app](guide/add-to-existing-app.md) | What `init` keeps, what `/join` asks, how to review it |
| [Staying in the loop](guide/staying-in-the-loop.md) | When agents ping you, the board, the automation levels |
| [Environments](guide/environments.md) | Local, test, preview and production. Where each key lives. |
| [Code style](guide/code-style.md) · [App conventions](guide/app-conventions.md) · [Testing](guide/testing.md) | The rules the builders follow, with the reason for each |
| [Principles](guide/principles.md) · [Evidence](guide/evidence.md) | The 10 ideas behind the kit, and the tests behind them |
| [Plugin plan](research/plugin-plan.md) | Why the plugin works the way it does |
| [Research](research/README.md) | [Foundations](research/foundations.md) · [Platform packs](research/platform-packs.md) · [Electron](research/electron-pack.md) · [Authorization](research/authorization.md) · [Agile flow](research/agile-flow.md) |

### What’s in this repo

```
AGENTS.md                  ← rules every agent follows, every session (Codex + Claude)
CLAUDE.md                  ← one line: @AGENTS.md
.agents/skills/            ← the 32 skills, master copy (Codex reads this)
.claude/skills/            ← the same skills (Claude Code reads this)
.claude/settings.json      ← Claude Code: blocked git commands and hooks
.claude/hooks/             ← the session-start and notify hooks
.codex/                    ← Codex: settings, command rules, and the same hooks
.github/ISSUE_TEMPLATE/    ← the slice issue template
stacks/                    ← 7 stack packs and 7 add-ons
cli/                       ← the onrails CLI
plugin/                    ← the plugin: the four entry skills, `update` and a copy of the CLI (generated)
.claude-plugin/            ← the plugin marketplace (Codex: .agents/plugins/)
guide/                     ← the guides above
research/                  ← the research and plans behind the kit (never copied into a project), indexed with provenance
assets/                    ← diagrams
scripts/sync-skills.mjs    ← keeps the skill copies identical, and makes plugin/skills
scripts/check-research.mjs ← checks a research folder: index, provenance, labels, re-check dates (ships in the research skill)
```

| Skills | |
|---|---|
| **You type** (5) | `idea` · `join` · `back` · `afk` · `update` |
| **Planning** (9) | `grill` · `wireframes` · `name` · `stack` · `secrets` · `research` · `pyramid` · `issues` · `routing` |
| **The loop** (10) | `coordinate` · `build` · `diagnose` · `pr-review` · `pr-security` · `qa` · `test-by-hand-as-the-user` · `ask` · `automation` · `retro` |
| **Know-how**, named in issues (6) | `web-performance` · `web-security` · `seo` · `a11y` · `dependencies` · `writing-for-agents` |
| **Stack packs** (2) | `stack-tanstack-start` · `stack-monorepo-expo` |

## 🤝 Contributing

Fixes and clearer words are welcome. To keep the kit small, start with an issue for a new skill, pack or add-on. [CONTRIBUTING.md](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Changelog](CHANGELOG.md)

Report security problems privately. [SECURITY.md](SECURITY.md)

## 🙏 Credits

| Who | What onRails took |
|---|---|
| **Matt Pocock** ([his video](https://www.youtube.com/watch?v=4DhcSPkEbwI) · [his skills](https://github.com/mattpocock/skills)) | The "grill me" interview (his [`grill-me`](https://github.com/mattpocock/skills/tree/main/skills/productivity/grill-me) skill), the push to do test-driven development with AI (his [`tdd`](https://github.com/mattpocock/skills/tree/main/skills/engineering/tdd) skill), and the skills adapted from his: `diagnose` (from [`diagnosing-bugs`](https://github.com/mattpocock/skills/tree/main/skills/engineering/diagnosing-bugs)), the red, green, refactor loop in `build`, the retro in `/back` and `/afk` (from [`retro`](https://github.com/mattpocock/skills/tree/main/skills/engineering/retro)) and `writing-for-agents` (from [`writing-for-agents`](https://github.com/mattpocock/skills/tree/main/skills/productivity/writing-for-agents)). MIT, see [NOTICE](NOTICE) |
| **Andy Hunt and Dave Thomas,** [*The Pragmatic Programmer*](https://pragprog.com/titles/tpp20/) | Tracer bullets: thin slices that run end to end, the idea behind the pyramid |
| **Kent Beck,** *Test-Driven Development: By Example* | Write the failing test first |
| **[Code with Antonio](https://www.youtube.com/@codewithantonio)** | Feature modules with views, sections and components |
| **[Ruby on Rails](https://rubyonrails.org/)** | Conventions over configuration, generators, and the name |
| **Google's [Zanzibar paper](https://www.usenix.org/conference/atc19/presentation/pang)** | Permissions by relationship |
| **TanStack, Clerk and Cloudflare** | Their own agent prompts, quoted and dated in the recipes and walkthroughs |

## 📜 Licence

[MIT](LICENSE). Use it, change it, ship with it.

---

<!-- onrails:signature start -->
<p align="center">
  <a href="https://jsmigen.dev">
    <img src="https://jsmigen.dev/brand/readme/professional-mark.svg" width="64" height="64" alt="JS Dev monogram">
  </a><br>
  Built by <a href="https://jsmigen.dev"><b>Jay Smigen</b></a><br>
  <sub>JS Dev · Full-stack software engineer</sub><br><br>
  <a href="https://jsmigen.dev">JS Dev</a> ·
  <a href="https://me.jsmigen.dev">Portfolio</a> ·
  <a href="https://jsmigen.dev/blog/">Build Log</a> ·
  <a href="https://www.linkedin.com/in/jayson-smigen/">LinkedIn</a> ·
  <a href="https://github.com/jsmigendevelopment">GitHub</a>
  <br><br>
  <sub>Build it right. Ship it.</sub>
</p>
<!-- onrails:signature end sha256=60f1ea1f381e9b6d2458a0cc4cd15e943393915d1873455b8d009d0cf06cc8c8 -->
