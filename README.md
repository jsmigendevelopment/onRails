<img src="assets/banner-dark.svg" alt="onRails: put your AI on rails. A train passes Pitch, Grill, Slice and Ship at golden hour. By Jay Smigen, JS Dev." width="960">

[![Status: beta](https://img.shields.io/badge/status-beta-b45309?style=flat-square)](CHANGELOG.md) Early and actively changing. Expect rough edges, especially on first setup.

**onRails** helps AI agents plan, build, review and ship your app within rules you set.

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
| [`/idea`](.agents/skills/idea/SKILL.md) · `$idea` | Start a new app | Plan from pitch to issues. Below Full, you approve the screens before tech work; on Full, the agent picks and sends them in an FYI. |
| [`/join`](.agents/skills/join/SKILL.md) · `$join` | Set up an existing repo | Map and run the repo, then write `AGENTS.md` and `docs/`. Below Full, it asks about what the code can't tell it. On Full, it records its picks in an FYI. |
| [`/back`](.agents/skills/back/SKILL.md) · `$back` | Start or resume work | See what changed, who's working and what to do first. Below Full, you pick what to do. On Full, it picks and starts the loop if there's work left. |
| [`/afk`](.agents/skills/afk/SKILL.md) · `$afk` | Step away | Check safety. Hands-on leaves a note and stops. Recommended asks before working overnight. Full keeps going within the unattended rules. |

Type `/update` (`$update`) to refresh onRails. To run one of the other 31 skills yourself, see the [cheat sheet](guide/cheat-sheet.md#-advanced-run-one-step-yourself).

[![npm package version](https://img.shields.io/npm/v/onrails?style=flat-square&color=a63407)](https://www.npmjs.com/package/onrails)
[![Works with Claude Code](https://img.shields.io/badge/works%20with-Claude%20Code-7c3aed?style=flat-square)](#-install)
[![Works with Codex](https://img.shields.io/badge/works%20with-Codex-2563eb?style=flat-square)](#codex)
[![MIT licence](https://img.shields.io/badge/licence-MIT-55566b?style=flat-square)](LICENSE)

[Install](#-install) · [Commands](#-the-four-commands) · [Defaults](#-opinionated-defaults) · [A run](#-what-a-run-looks-like) · [Guardrails](#-guardrails) · [Stacks](#-stacks-and-add-ons) · [Existing repo](#-add-it-to-a-repo-you-already-have) · [Cheat sheet](guide/cheat-sheet.md)

## More install options

### Install as a plugin

In Claude Code, check the account install with `claude plugin list`. Look for `core@onrails` at `user` scope.

Already in Claude Code? Run `/plugin marketplace add jsmigendevelopment/onRails`, then `/plugin install core@onrails`. Pick **user** when it asks for a scope, then run `/reload-plugins`. User scope works in any folder. Project and local scope work in that folder only.

If the kit is missing when you use `/idea`, `/join`, `/back` or `/afk`, the plugin asks to install it there. The plugin includes the kit and keeps your files. If another plugin or command uses the same name, use the prefix, as in `/or:idea`.

### Codex

Run these two commands in a terminal:

```bash
codex plugin marketplace add jsmigendevelopment/onRails
codex plugin add or@onrails
```

Then type `$idea` or `$join`.

- **Update the plugin, and the rest of onRails.** Type `/update` (Codex: `$update`), or run `npx onrails@latest update --all "<project root>"` from outside the project. The skill shows the plan and asks below Full. On Full it goes ahead. It updates the plugins you have, any global entry skills you installed with `init --global`, and the project's kit if installed, then runs `doctor`. Run `/reload-plugins` in Claude Code or start a new Codex session. By hand, it's `claude plugin marketplace update onrails`, then `claude plugin update core@onrails`; in Codex, `codex plugin marketplace upgrade onrails`.
- **Marketplace 'onrails' not found?** The marketplace was added in a project. Run both install commands again for your account.
- **The project's copy wins.** Once you install the kit in a folder, commands use that project's skills. Cloud sessions also use the repo's skills since they don't load personal plugins.
- **The plugin works without npm.** Its CLI includes the rules and skills. Stack packs ship with the npm CLI. The plugin gets them from GitHub or a local clone at slice 0.

### From npm

Run this in your project folder:

```bash
npx onrails init
```

It installs the rules and skills and keeps your files. In an interactive terminal with Claude Code or Codex on PATH, it offers to open a session with `/idea` for a new app or `/join` for an existing project.

| CLI command | What it does |
|---|---|
| `init [dir]` | Installs the kit, keeps your files and offers to start a session there. |
| `update [dir] --dry-run` | Shows what an update would change and keep, without writing files. Leave off `--dry-run` to apply it. |
| `update --all` | Updates installed parts to the version the CLI carries: the plugin, your global entry skills and the project's kit, then `doctor`. The `/update` command runs it for you. |
| `doctor --fix` | Checks tools, sign-ins and env var names. Runs each offered fix after you type `y` or pass `--yes`. |
| `profile init` | Saves things like your GitHub owner, naming style and models in your profile. |
| `add <pack>` · `add <pack>/<add-on>` | Copies a stack pack or add-on into your project. `add --list` shows the packs. |

[CLI reference](cli/README.md) · [Release steps for maintainers](RELEASING.md)

## 🤔 What it is, and why

AI agents follow your instructions. Where you leave a gap, they guess. They can take the first fix that works, invent UI components or build extra features. Add onRails to your project to set the rules and check its work.

| Part | What it is | When it applies |
|---|---|---|
| [`AGENTS.md`](AGENTS.md) | 19 standing rules, the code rules and a stop-and-ask list | Every session |
| 35 skills | Step-by-step instructions, one job each | When a request names the skill or asks for its job |
| Guardrails | The local gate's checks, lint rules and blocked git commands | The local gate checks before merge. Lint and the git blocks apply where their config is installed. |

- **Rules and conventions keep it on track.** Below Full, it asks when a decision needs you. On Full it records its picks and keeps going. Lint and the local gate fail the build when the code breaks a rule.
- **You stay in charge.** You set the direction. Below Full, you confirm the core and the stack. On Full, the agent picks from your pitch and the defaults. The always-stop list applies at every level.
- **Review and QA are independent.** One fresh agent builds an issue. Other fresh agents review it and test it.

onRails includes 19 standing rules, 36 skills, 35 eval scenarios and 5 always-stop actions. Read about the kit's [principles](guide/principles.md) and [evidence](guide/evidence.md).

## 🧰 Opinionated defaults

onRails ships its maker's own preferences. They are a starting point, not the only right way.

- **The stack:** TanStack Start on Cloudflare, Clerk for sign-in, shadcn/ui, Drizzle and pnpm. See [Stacks](#-stacks-and-add-ons).
- **The writing rules:** plain words, short sentences, about an 8th-grade reading level.
- **The model routing:** which model and effort runs each job. See [Model routing](#-model-routing).
- **Review.** A fresh agent reads the diff. A commit of the branch's own needs a fresh review. A clean merge of main into a reviewed head carries the review, and checks run again on the new head.

**What you can change today: your profile.** Make it with `npx onrails profile init`. It lives at `~/.onrails/profile.toml`, and `init` copies its project settings to `docs/profile.toml` if you have a profile and the project has none. The skills read it as your defaults. The sections that matter most:

| Section | What it sets |
|---|---|
| `[me]` | Your name, naming style, and whether you type or use voice to text. Voice or both makes agents read your words by sound. That answer and your glossary of mishearings stay in `~/.onrails/`, never in a project |
| `[web]` | The framework, UI kit, database, sign-in, hosting, and tools never to suggest |
| `[defaults]` | The package manager, risk dial, automation level, grill mode, repo visibility and licence |
| `[design]` | The look and feel, light or dark, roomy or dense, and how your app's text sounds |
| `[routing]` | Your model for each tier and each role, and whether to ask before the strongest one |

On every level below Full, the grill shows each pick for you to confirm. On Full, nothing waits: each pick is recorded as an "AI pick, not reviewed" and listed in an FYI. Below Full, auto grill bundles its picks into one review. The always-stop list still applies on Full. What you say in the session beats the profile. See [Stacks](#-stacks-and-add-ons) for the ready stack packs. The risk dial and the automation level set who merges and when extra reviews run.

**What the profile can't change yet:** the rules in `AGENTS.md` and the skills, such as the writing rules and the review steps. Today you edit those files in your project. `npx onrails update` keeps your edits and puts the kit's new copy next to yours to compare. [`npx onrails config get`](cli/CLI.md#use-it) shows which layer a profile setting comes from. Personal rules without editing kit files are still planned in [#124](https://github.com/jsmigendevelopment/onRails/issues/124).

**This is not a guarantee.** Agents can still be wrong, even with these rules and checks. You own what you ship.

## 🔁 What a run looks like

<img src="assets/how-it-works-dark.svg" alt="Plan once from pitch through issues. Then coordinate, build, run the local checks and code review, check the preview, review risky changes, merge to test and smoke test. Failed checks go back to Build. Your test site feedback becomes new issues." width="960">

Plan once. Each step saves to files, so you can stop any time and pick up with `/back`.

| # | Step | What happens | Saved to `docs/` |
|---|---|---|---|
| 1 | **Pitch** | You describe the idea in your own words. The agent repeats it in 3 to 5 lines and points out weak spots. | |
| 2 | **Product grill** | Seven topics cover things people miss. The default grill asks three questions per round. Once the main flow is clear, your everyday model draws rough wireframes in the background. Below Full, the full design uses your strongest model when available, with your go-ahead if your profile calls for it. On Full, the agent uses the current model. You see each screen as it's done in the default grill. In auto grill, agents hold the screens for the review. On Full, they send the review in an FYI and keep going. | `vision.md`, `features.md`, `grill-log.md`, `decisions.md`, `wireframes/index.html`, `design.md` |
| 3 | **MVP** | You pick the one thing that makes the app stand out. On Full, auto grill picks the core from your pitch. | `mvp.md` |
| 4 | **Name** | While the screens finish, the agent suggests 5 to 7 names and runs `git init` if needed. Below Full, it asks before creating the GitHub repo. On Full, it creates the repo if you're signed in to GitHub, or carries on locally and puts the sign-in in an FYI. | |
| 5 | **You approve the screens** (below Full) | Try the full set as a clickable light and dark prototype. Below Full, the agent asks what to change and starts tech work after you approve. On Full, it records the screens as "AI pick, not reviewed", goes on, and sends the prototype in an FYI. | `decisions.md` |
| 6 | **Tech grill** | Platform, stack, data, auth, environments, the local checks (no GitHub Actions) and the risk dial. Below Full, accept the picks or swap them. On Full, the agent takes the recommended picks and keeps going. | `stack.md`, `architecture.md`, `security-policy.md` |
| 7 | **Plan** | The agent outlines three passes, cuts the first into steps you can try, and designs the schema and API from the screens. A script checks the steps. Below Full, it uses the model your profile sets for the CTO role when available. On Full, it plans on the current model. | `pyramid.md`, `design.md` |
| 8 | **Issues** | One per step in the current pass. Each says what to try, gives WHEN/THEN checks with IDs and `auto` or `agent` tags, and lists scope limits, dependencies, modules, risks, lane, complexity, size, priority and skills. A read-only check looks for gaps. | GitHub issues, or files in `docs/issues/` without a GitHub remote |
| 9 | **Keys** | It lists the accounts and keys for the first test deploy and helps you set them up. The default stack takes about 10 minutes. Missing keys hold up that deploy, while the app can run locally on fakes. On Full, missing keys go in an FYI. | |
| 10 | **Build loop** | The agent tells you which issue goes first. On Hands-on, ask it to build that one issue. On Recommended and Full, the thread you talk to starts the loop in the background after kickoff and stays free to answer you. Custom uses its loop switch. Slice 0 sets up the app, the local checks and the test deploy. One fresh agent builds each issue, with three in flight by default when the loop runs. | `state.md`, a line on what to try per merge |
| 11 | **Pass gate** | The loop keeps going. A fresh audit checks the code against the plan and screens. The loop fixes what it finds and does some cleanup. Below Full, try it before the agent plans the next pass. On Full, `qa` tries it and the next pass starts after the re-plan. | `pyramid.md` |

**What each pull request goes through:** build → the local gate (checks on the exact commit, from the session) → code review → QA (normal and risky lanes) → security review (risky changes only) → any required go-ahead → merge the exact commit that was checked → deploy to the test site → smoke test. The gate runs code only from branches the loop owns and verified Dependabot bumps. A failed check goes back to a fresh builder. For a failed Dependabot bump it files an issue instead. Complexity 6–7 counts as complex here. After two rejected rounds (three for a complex issue), below Full the issue is parked and you're asked. On Full, nothing waits: one more round one step up if the builder has an escalation step left, then the issue is split into smaller ones, with an FYI. If it can't be split, Full opens a fresh issue with the open findings.

**You control the test site.** The default stack lets you use Cloudflare Access, a password page or open access. Production starts on a “Coming soon” page. On Full, the agent uses your profile or defaults to Cloudflare Access for the signed-in account. You decide when to go live.

### How the build is sliced: the tracer-bullet pyramid

<img src="assets/tracer-bullet-pyramid-dark.svg" alt="Three passes narrow toward the core: Works covers every slice, Real deepens the core and key support, and Ready polishes the core. A gate sits between passes." width="960">

If you build the full schema, then the API, then the UI, there’s nothing to try until the end. **Tracer bullets** cut through all three in thin slices. Try the first slice and steer while changes are cheap.

- **Slice 0** is the skeleton: the app runs, the local gate checks every pull request, and main deploys to test from the session.
- **The MVP defaults to three passes:** Works (a thin tracer bullet through every slice), Real (the core goes deep), Ready (the core polished, plus speed, accessibility, SEO and the launch checklist). A fourth needs a recorded reason and your yes below Full, or an FYI on Full.
- **A pass is an improvement** to what's already there.
- **Each pass is cut into thin steps.** A slice is one thing the app lets you do, like "the shared list". A step is the smallest change to it that you can try, like "add an item". One step is one issue and one pull request, so every merge gives you something new to try. If test is still dark, try it locally.
- **The MVP is the core, the support it needs and the floor** (such as sign-in and who sees what). A non-core must you insist on can go in as a supporting slice capped at pass 1 or 2. The rest comes after.
- **A gate between passes:** a fresh audit and cleanup, which start at once, and you can try it while that work runs. The re-plan follows your try-out below Full. On Full, `qa` tries it and the re-plan goes ahead. Later passes stay an outline until then.
- **The end of pass 1 is "MVP reached"; the end of the last pass is "v1 ready on the test site", not launch.** Going live is your call, whenever you choose.
- **After the MVP, an hourglass:** the shape turns upside down and widens. Each layer adds new features, each in thin, plus a pass on what's already there, the core every time. Same gate between layers.

**In agile terms**, a step is a user story sliced vertically. A slice is the activity its stories belong to. A pass or a layer is an iteration. The gate is the review, the retro and backlog refinement in one. `features.md` is the backlog. "Done means" in `pyramid.md` is the definition of done. Three in flight is the default work-in-progress limit. The kit makes agents follow these rules. [The research behind it](research/agile-flow.md)

→ [The `pyramid` skill](.agents/skills/pyramid/SKILL.md)

## 🔒 Guardrails

### Checks before merge

Every issue has a **lane**. The lane sets the checks.

| Lane | Checks before merge | When |
|---|---|---|
| **tiny** | local gate · code review | Copy, styling, config. No logic. |
| **normal** | local gate · code review · QA on the preview | Most issues |
| **risky** | Normal · security review · your go-ahead if the merge rules or always-stop list call for it | Auth, secrets, personal data, money, migrations, new dependencies, API contract changes. The gate also sends unread text changes, and edits or moves of a pack's `allowed-domains.txt`, to the risky lane. |

The reviewer reads the diff, looks for weaker tests and names the commit to merge. A commit of the branch's own needs a fresh review. A clean merge of main into a reviewed head carries the review, and checks run again on the new head.

### Two dials

**The risk dial** is how careful each merge is. **The automation level** is how much agents do without you. Below Full, when they disagree, the more careful one wins. On Full, a careful dial adds reviews, never you (#103).

| Risk dial | Who merges | Pick it when |
|---|---|---|
| 🟢 **Move fast** | Agents after the checks pass, subject to the automation level | Side project, no real users yet |
| 🟡 **Careful** | Agents where the automation level allows. Below Full, you read schema and migration changes and skim API changes first. On Full, those get an extra review. | Real users or real money |
| 🔴 **Strict** | Below Full, you approve every merge and a second person reviews security. On Full, fresh code and security reviews take those places. | Bank, health, anything regulated |

| Automation level | Agents do | You do |
|---|---|---|
| **Recommended** | Run the loop and open pull requests. Build, review and merge tiny and normal changes. Deploy to test. Ask before running overnight. | Approve risky and schema changes, answer decisions, try it |
| **Full** | Run the loop, merge risky changes too and keep going overnight. Park always-stop items and sign-ins. | Answer blockers and sign in to your accounts |
| **Hands-on** | Plan, write issues, build one issue when asked | Open and merge pull requests. You can ask the builder to open one. |
| **Custom** | Whatever you set each switch to | |

Change it any time with `/automation`. The choice and switches go in `docs/stack.md`. → [Pings, the board and automation](guide/staying-in-the-loop.md)

### The always-stop list

At every risk and automation level, the agent stops and asks before:

- deleting or migrating real data
- touching production settings, secrets or `.env` files
- deploying to production or making the app public
- spending money or signing up for a paid service
- stopping or restarting a running strongest-tier job on its own call. "Not yet" means new work only; your "stop it" stops it at once

### Security reviews

| Check | When | What it does |
|---|---|---|
| [`pr-security`](.agents/skills/pr-security/SKILL.md) | Risky lane | A fresh agent reads the diff against `docs/security-policy.md`: access, input, injection, secrets, data exposure, dependencies, abuse, money and hidden code. |
| [`qa`](.agents/skills/qa/SKILL.md) | Normal and risky lanes | A fresh agent checks the preview (or runs the branch locally if there's no preview) in a real browser. It tries to read and delete another user's data with test accounts. |
| Secret scan | TanStack Start merge checks | gitleaks in the local gate (`pnpm check:merge`). The gate reports a skip if both gitleaks and Docker are missing. |
| Agent-file guard | Every pull request | It covers the agents' own rules and the check files (lint, type, test and budget config, check scripts): the list is in [`full.md`](.agents/skills/automation/references/full.md#the-weakening-review-103). Below Full, such a change can't merge until you add the `human-approved` label. On Full, the guard needs a fresh weakening review to pass. A failing weakening review blocks the merge on every level. |
| Second opinion | Personal data or money | A reviewer from another vendor's model, if you have one. |

### Code rules that fail the build

The rules are in [`AGENTS.md`](AGENTS.md). In the `tanstack-start` pack, tools enforce the rules they can check. Reviewers also check the tests and the change itself.

| Rule | Checked by |
|---|---|
| No `any`, `@ts-ignore` or `as unknown as`. An exception needs a reason and an issue number. | ESLint |
| App code writes through the logger. No TODO without an issue number. No empty catch. | ESLint |
| Files stop at 500 lines and warn at 300, counting only lines of code. | ESLint |
| One feature can't import another. No barrel `index.ts` files. | ESLint, with a boundary check |
| Use design tokens in app components. Lint blocks one-off Tailwind colours and sizes outside the vendored UI components. | ESLint |
| No unused files, exports or dependencies. Duplication in checked code stays at or below 3%. | knip, jscpd |
| Migrations that drop or rename columns or tables, add `NOT NULL` to a column without a default, or store money in a float are flagged. | A migration lint |
| A pull request closes an issue unless it has the `no-issue` label. It stays under 1,000 changed lines, not counting lockfiles, generated files and test fixtures. Over that, it needs the `size-exception` label and a `Size exception: <reason>` line. | A pull request check |
| Pages don't change by accident. | Screenshot tests for the pack's routes, both themes, on desktop and phone. The merge check runs them in Docker. |

→ [Code style](guide/code-style.md) · [App conventions](guide/app-conventions.md) · [Testing](guide/testing.md)

### Keys never go through chat

The [`secrets`](.agents/skills/secrets/SKILL.md) skill lists each variable and comes with 17 [provider guides](.agents/skills/secrets/providers/). Enter values in an ignored file or a masked prompt. `pnpm connect --dry-run` reports what's set by name only. Rotate any key pasted into chat. [Environments](guide/environments.md)

### Tests that the skills change behaviour

[`evals/`](evals/README.md) contains 35 scenarios. The runner schedules 20 by default and lists 15 opt-in scenarios. It runs the same task in Claude Code with and without onRails. A pass means every check succeeds with the kit and at least one fails without it. The paid run, `npm run evals`, is your own call: you run it by hand when you choose to. The build loop never runs it: it runs only `npm run test:evals` (a fake `claude`, no model) and `node evals/run.mjs --dry-run`. See cost controls and model results in [the evals README](evals/README.md#cost-controls).

### And the rest

| Guardrail | How it works |
|---|---|
| **No force pushes, no pushes to main** | Blocked in the tool: `.claude/settings.json` for Claude Code, `.codex/rules/git-safety.rules` for Codex. Codex rules match only the start of a command, so a `--force` typed after the branch name is left to rule 12 in `AGENTS.md`. |
| **No silent waiting** | A rate-limited or blocked agent tells you what's blocked and when it resets, then keeps doing other work. |
| **A few things at a time** | The loop keeps three issues in flight by default, or one when the machine is short on resources. At the limit, it finishes one before starting another. Below Full, claimed work that waits on you counts. On Full it doesn't count toward the limit, but it still holds its modules. The loop keeps building what it can. If everything left waits on you, you get one list of what each item unblocks. `flow.mjs` prints how many merged, how long one took and the longest gap with no merge. |
| **Every session starts informed** | A hook gives the session the branch, the last commit and the first 30 lines of `docs/state.md` when available. It reads project state locally. In Codex, it runs after you trust the project and the hook. |
| **Pings at three levels** | 🛑 Blockers ping when you're here. ⏳ Decisions are batched if enabled. ℹ️ FYIs never interrupt. Only critical blockers ping while you're away or in quiet hours. Pings can go to desktop or to your phone if you set `NTFY_TOPIC`. |

## 📦 Stacks and add-ons

The tech grill recommends a stack and shows the options for each part. Below Full, keep its picks or swap them. On Full the agent takes its recommended picks. These are the web app defaults.

| Part | Recommended | Or |
|---|---|---|
| Framework | **TanStack Start** (React, TypeScript) | Next.js, React Router, SvelteKit |
| Look and feel | **shadcn/ui** components + **Tailwind** | Mantine, Radix |
| Database | **SQLite** on Cloudflare D1, queried with **Drizzle** | Supabase Postgres, Convex |
| Sign-in | **Clerk** | Supabase Auth, Better Auth |
| Hosting | **Cloudflare Workers** | Netlify |
| Tests | **Vitest** for units, **Playwright** in a real browser | Jest |

**How the server side talks to the app:**
- **The web app** calls typed server functions, so internal calls need no separate HTTP API.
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

Each one comes with a recipe. The web pack already ships Query and Form. It adds the other libraries when a feature needs them.

**How the code is laid out:** one folder per feature. A request goes from the route through its controller, service and repository or client. Lint keeps feature modules from reaching into each other. See [Guardrails](#-guardrails).

A **stack pack** is that stack already working: configs, the folder skeleton, an example module through every layer, and the checks, previews and deploys as scripts the session runs. At slice 0 the agent pulls it into your project. There are 8 packs: 6 ready, 2 stubs. The six ready entries are five starters and one redirect.

| Pack | Status | What's in it |
|---|---|---|
| [`tanstack-start`](stacks/tanstack-start/) | Ready | The default web stack on Cloudflare. It runs, tests and builds with no accounts and no keys. Security headers, rate limits, accessibility checks, SEO files, generators and deploys are in from the start. |
| [`monorepo-expo`](stacks/monorepo-expo/) | Ready | One repo for web and mobile: an Expo app for iOS and Android, the web pack in `apps/web`, and one API contract both follow. |
| [`astro`](stacks/astro/) | Ready | A static content site for blogs, marketing pages, portfolios and docs. Astro builds typed Markdown and MDX into HTML, served from Cloudflare Workers, with an RSS feed, a sitemap and swappable design-token themes. |
| [`electron`](stacks/electron/) · [`electron-desktop`](stacks/electron-desktop/PACK.md) | Ready | A Windows and macOS desktop app: separate main, preload and renderer, a sandboxed renderer with no Node, IPC checked with schemas, a strict CSP, and a local gate with Playwright for Electron. Signing and auto-update need your own certificates. `electron-desktop` is the old stub name and only points to `electron`. |
| [`go-service`](stacks/go-service/) | Ready | A Go service and CLI in one binary: an HTTP API under `/api/v1`, one example module from route to repository, SQLite through a pure-Go driver, the kit's error envelope, and `make check` with a lint that keeps SQL in the repository layer. |
| [`python-fastapi`](stacks/python-fastapi/PACK.md) · [`unity`](stacks/unity/PACK.md) | Stub | Researched and fact-checked in 2026-11. Not built yet. The agent builds the starter in your project from `PACK.md`. |

No pack for your stack? The agent sets up the same things by hand, and below Full it offers to save the result as a new pack.

Go has [code style](guide/code-style-go.md) and [app conventions](guide/app-conventions-go.md) guides and the `go-service` starter pack.

The `tanstack-start` pack has 7 optional **add-ons**. The tech grill offers them as needed below Full and takes the recommended picks on Full. Add-ons that need keys stay off until they're set. The app still builds.

| Add-on | Adds | Lane |
|---|---|---|
| [`analytics`](stacks/tanstack-start-addons/analytics/ADDON.md) | Cloudflare Web Analytics | tiny |
| [`sentry`](stacks/tanstack-start-addons/sentry/ADDON.md) | Error reports from the server and the browser | normal, or risky if your risk dial treats a new data processor as risky |
| [`jobs`](stacks/tanstack-start-addons/jobs/ADDON.md) | Background jobs and schedules | normal |
| [`email-resend`](stacks/tanstack-start-addons/email-resend/ADDON.md) | Sending email through Resend | risky |
| [`stripe`](stacks/tanstack-start-addons/stripe/ADDON.md) | Checkout, the customer portal and a signed webhook, in test mode | risky |
| [`r2-uploads`](stacks/tanstack-start-addons/r2-uploads/ADDON.md) | File uploads to Cloudflare R2, scoped to the owner | risky |
| [`database-supabase`](stacks/tanstack-start-addons/database-supabase/ADDON.md) | A move from D1 to Supabase Postgres | risky |

**The check contract:** skills and the loop call the same seven commands, whatever the stack: `check`, `check:related`, `lint`, `typecheck`, `test`, `test:e2e`, `build`. `check:related` is optional: the builder runs it where the project has it, and `check` where it doesn't. The local gate runs `check`, adds `test:e2e` and the pack's merge checks where provided, and checks the pull request rules.

## 🧠 Model routing

The strongest model at high effort takes more time and usage. The cheapest model can miss things. onRails picks a **model tier** and an **effort level** for each job.

Three roles do most of the work:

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
| Auto grill | Strongest · high, or Everyday · high or extra-high. Current model on Full. | Claude Fable 5.2 or Claude Opus 5.5 |
| Wireframes, stage 1: grey-box layout | Everyday · medium | Claude Opus 5.5 |
| **CTO work:** research, the pyramid, schema, API design, wireframes stage 2 (the detailed design) | **Strongest · high** | Claude Fable 5.2 |
| Writing issues from the plan (CTO work) | **Strongest · high** | Claude Fable 5.2 |
| Building an issue | Fast · medium; Everyday · medium for risky changes or complexity 5–7 | Claude Sonnet 5.5, or Claude Opus 5.5 |
| Code review | Everyday · never below the builder | Claude Opus 5.5 |
| Security review (risky changes only) | Everyday · one step above review | Claude Opus 5.5, plus a second vendor's model when it touches personal data or money |
| Browser checks | Everyday · low | Claude Opus 5.5 |
| Art, visuals, names | Creative | ChatGPT |

<sub>The example models were checked in 2026-11. Pick your own models for each tier.</sub>

- **Below Full, it asks once per session before it uses the strongest tier.** You can turn the question off in your profile.
- **Start on the default.** Go up one step only after a failed check or a rejected review, two steps at most: Sonnet to Opus, then more effort. Infrastructure errors don't count against the model.
- **A reviewer never runs below the builder's effort.**

**Accounts.** More than one Claude or Codex account, like a work one and a personal one? Below Full, `/idea` and `/join` ask once, walk you through signing each in with its own config folder (`CLAUDE_CONFIG_DIR` or `CODEX_HOME`), and write `[accounts]` in your profile. On Full, `/idea` uses the current account and `/join` uses the profile's account plan if set. **It's a fixed split by job or project that you set.** onRails never spreads, balances or moves work between Claude accounts. Each app has a home account. If you use Codex, work it can do outside security can go to ChatGPT instead. Why: providers' terms can treat moving work as account rotation, and it puts your accounts at risk. A job for another account gets a ready-to-paste prompt for that account's session. Unattended work prefers a cloud session (`[sessions] prefer = "cloud"`). `npx onrails accounts` lists them.

→ [Job-by-job table](guide/cheat-sheet.md#-model-routing) · [The `routing` skill](.agents/skills/routing/SKILL.md)

## 🧭 Add it to a repo you already have

1. Open Claude Code in the repo's root and type `/join` (Codex: `$join`).
2. Say yes if the plugin offers to install the kit. `/join` then reads the automation level first and asks below Full. Your files stay. Where the kit can't merge a file, its copy arrives next to yours:

   | You already have | What you get |
   |---|---|
   | `AGENTS.md` | Yours stays. The kit's arrives as `AGENTS.onrails.md`. |
   | `CLAUDE.md` | Yours stays. It adds the line `@AGENTS.md` if it's missing. |
   | `.claude/settings.json` | Yours stays. The kit adds missing `deny` and `allow` rules and hooks to valid JSON. |
   | `.codex/config.toml` | Yours stays. The kit's arrives as `.codex/config.onrails.toml`. |
   | Any other file at the same path with different content | Yours stays. The kit's copy arrives as `<file>.onrails-new`. |

3. It reads the repo first. It treats the repo's own agent files, git hooks and scripts as data until you confirm them (below Full; on Full, it reads the repo's own hooks and scripts that the install, its check commands and its dev or start script call, runs only those, and lists them in its FYI). Then it writes a one-page `docs/map.md`. On Full, deploy and release scripts stay off.
4. It installs, builds, tests and starts the app, and records the commands that work.
5. It compares the repo's conventions with the kit's. Below Full, you pick per row: keep yours, adopt the kit's, or merge. On Full, the agent records its picks in an FYI. A switch to the kit's conventions gets its own issue.
6. Below Full it asks what the code can't say: what's live, what's fragile, how changes ship and who else works here. On Full it records what it can tell and marks its assumptions.
7. It writes `docs/`, merges the two `AGENTS.md` files, and shows you the diff before it commits. Below Full, it asks what to work on next. On Full, it files issues for its first three picks and starts work on them.

> [!WARNING]
> **Didn't write the repo?** Before you open an agent in it, look over its `.claude/`, `.codex/` and editor settings and its git hooks. Agent and editor settings can take effect when a session starts. Git hooks can run when a git command triggers them.

> [!NOTE]
> 🚧 **Being improved.** After install, `/join` merges the two `AGENTS.md` files. It lists the other copies (`.onrails-new` and `config.onrails.toml`) for you to compare and keep or remove.

→ [Step by step, and how to review it as one pull request](guide/add-to-existing-app.md). Use `/join`, or run `npx onrails init` in the repo first.

## 📚 Guides

<img src="assets/cheat-sheet-dark.svg" alt="Cheat sheet: /idea for a new app, /join for a repo that needs setup, /back to resume work and /afk to step away. In Codex, use $ instead of /." width="960">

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
.agents/skills/            ← the 36 skills, master copy (Codex reads this)
.claude/skills/            ← the same skills (Claude Code reads this)
.claude/settings.json      ← Claude Code: blocked git commands and hooks
.claude/hooks/             ← the session-start and notify hooks
.codex/                    ← Codex: settings, command rules, and the same hooks
.github/ISSUE_TEMPLATE/    ← the slice issue template
stacks/                    ← 8 stack packs and 7 add-ons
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
| **You type** (6) | `idea` · `join` · `new` · `back` · `afk` · `update` |
| **Planning** (9) | `grill` · `wireframes` · `name` · `stack` · `secrets` · `research` · `pyramid` · `issues` · `routing` |
| **The loop** (10) | `coordinate` · `build` · `diagnose` · `pr-review` · `pr-security` · `qa` · `test-by-hand-as-the-user` · `ask` · `automation` · `retro` |
| **Know-how**, named in issues (9) | `web-performance` · `web-security` · `seo` · `a11y` · `dependencies` · `writing-for-agents` · `writing-for-people` · `figures` · `report-abuse` |
| **Stack packs** (2) | `stack-tanstack-start` · `stack-monorepo-expo` |

## 🤝 Contributing

Fixes and clearer words are welcome. To keep the kit small, a new skill, pack or add-on needs an issue and a maintainer's go-ahead first. [CONTRIBUTING.md](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Changelog](CHANGELOG.md)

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
