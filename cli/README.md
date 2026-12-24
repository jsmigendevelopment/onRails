<!-- Made by scripts/npm-readme.mjs from README.md and cli/CLI.md. Edit those, then run it. -->

<img src="https://raw.githubusercontent.com/jsmigendevelopment/onRails/main/assets/banner-dark.svg" alt="onRails: put your AI on rails. A train passes Pitch, Grill, Slice and Ship at golden hour. By Jay Smigen, JS Dev." width="960">

[![Status: alpha](https://img.shields.io/badge/status-alpha-b45309?style=flat-square)](https://github.com/jsmigendevelopment/onRails/blob/main/CHANGELOG.md) Early and actively changing. Expect rough edges, especially on first setup.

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
| [`/idea`](https://github.com/jsmigendevelopment/onRails/blob/main/.agents/skills/idea/SKILL.md) · `$idea` | Start a new app | Plan from pitch to issues. Below Full, you approve the screens before tech work; on Full, the agent picks and sends them in an FYI. |
| [`/join`](https://github.com/jsmigendevelopment/onRails/blob/main/.agents/skills/join/SKILL.md) · `$join` | Set up an existing repo | Map and run the repo, then write `AGENTS.md` and `docs/`. Below Full, it asks about what the code can't tell it. On Full, it records its picks in an FYI. |
| [`/back`](https://github.com/jsmigendevelopment/onRails/blob/main/.agents/skills/back/SKILL.md) · `$back` | Start or resume work | See what changed, who's working and what to do first. Below Full, you pick what to do. On Full, it picks and starts the loop if there's work left. |
| [`/afk`](https://github.com/jsmigendevelopment/onRails/blob/main/.agents/skills/afk/SKILL.md) · `$afk` | Step away | Check safety. Hands-on leaves a note and stops. Recommended asks before working overnight. Full keeps going within the unattended rules. |

Type `/update` (`$update`) to refresh onRails. To run one of the other 19 skills yourself, see the [cheat sheet](https://github.com/jsmigendevelopment/onRails/blob/main/guide/cheat-sheet.md#-advanced-run-one-step-yourself).

[![npm package version](https://img.shields.io/npm/v/onrails?style=flat-square&color=a63407)](https://www.npmjs.com/package/onrails)
[![Works with Claude Code](https://img.shields.io/badge/works%20with-Claude%20Code-7c3aed?style=flat-square)](#-install)
[![Works with Codex](https://img.shields.io/badge/works%20with-Codex-2563eb?style=flat-square)](#codex)
[![MIT licence](https://img.shields.io/badge/licence-MIT-55566b?style=flat-square)](https://github.com/jsmigendevelopment/onRails/blob/main/LICENSE)

[Install](#-install) · [Commands](#-the-four-commands) · [Defaults](#-opinionated-defaults) · [A run](#-what-a-run-looks-like) · [Guardrails](#-guardrails) · [Stacks](#-stacks-and-add-ons) · [Existing repo](#-add-it-to-a-repo-you-already-have) · [Cheat sheet](https://github.com/jsmigendevelopment/onRails/blob/main/guide/cheat-sheet.md)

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

[CLI reference](https://github.com/jsmigendevelopment/onRails/blob/main/cli/README.md) · [Release steps for maintainers](https://github.com/jsmigendevelopment/onRails/blob/main/RELEASING.md)

## 🤔 What it is, and why

AI agents follow your instructions. Where you leave a gap, they guess. They can take the first fix that works, invent UI components or build extra features. Add onRails to your project to set the rules and check its work.

| Part | What it is | When it applies |
|---|---|---|
| [`AGENTS.md`](https://github.com/jsmigendevelopment/onRails/blob/main/AGENTS.md) | 17 standing rules, the code rules and a stop-and-ask list | Every session |
| 24 skills | Step-by-step instructions, one job each | When a request names the skill or asks for its job |
| Guardrails | The local gate's checks, lint rules and blocked git commands | The local gate checks before merge. Lint and the git blocks apply where their config is installed. |

- **Rules and conventions keep it on track.** Below Full, it asks when a decision needs you. On Full it records its picks and keeps going. Lint and the local gate fail the build when the code breaks a rule.
- **You stay in charge.** You set the direction. Below Full, you confirm the core and the stack. On Full, the agent picks from your pitch and the defaults. The always-stop list applies at every level.
- **Review and QA are independent.** One fresh agent builds an issue. Other fresh agents review it and test it.

onRails includes 17 standing rules, 24 skills, 36 eval scenarios and 6 always-stop actions. Read about the kit's [principles](https://github.com/jsmigendevelopment/onRails/blob/main/guide/principles.md) and [evidence](https://github.com/jsmigendevelopment/onRails/blob/main/guide/evidence.md).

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

**What the profile can't change yet:** the rules in `AGENTS.md` and the skills, such as the writing rules and the review steps. Today you edit those files in your project. `npx onrails update` keeps your edits and puts the kit's new copy next to yours to compare. [`npx onrails config get`](https://github.com/jsmigendevelopment/onRails/blob/main/cli/CLI.md#use-it) shows which layer a profile setting comes from. Personal rules without editing kit files are still planned in [#124](https://github.com/jsmigendevelopment/onRails/issues/124).

**This is not a guarantee.** Agents can still be wrong, even with these rules and checks. You own what you ship.

## 🔁 What a run looks like

<img src="https://raw.githubusercontent.com/jsmigendevelopment/onRails/main/assets/how-it-works-dark.svg" alt="Plan once from pitch through issues. Then coordinate, build, run the local checks and code review, check the preview, review risky changes, merge to test and smoke test. Failed checks go back to Build. Your test site feedback becomes new issues." width="960">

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

<img src="https://raw.githubusercontent.com/jsmigendevelopment/onRails/main/assets/tracer-bullet-pyramid-dark.svg" alt="Three passes narrow toward the core: Works covers every slice, Real deepens the core and key support, and Ready polishes the core. A gate sits between passes." width="960">

If you build the full schema, then the API, then the UI, there’s nothing to try until the end. **Tracer bullets** cut through all three in thin slices. Try the first slice and steer while changes are cheap.

- **Slice 0** is the skeleton: the app runs, the local gate checks every pull request, and main deploys to test from the session.
- **The MVP defaults to three passes:** Works (a thin tracer bullet through every slice), Real (the core goes deep), Ready (the core polished, plus speed, accessibility, SEO and the launch checklist). A fourth needs a recorded reason and your yes below Full, or an FYI on Full.
- **A pass is an improvement** to what's already there.
- **Each pass is cut into thin steps.** A slice is one thing the app lets you do, like "the shared list". A step is the smallest change to it that you can try, like "add an item". One step is one issue and one pull request, so every merge gives you something new to try. If test is still dark, try it locally.
- **The MVP is the core, the support it needs and the floor** (such as sign-in and who sees what). A non-core must you insist on can go in as a supporting slice capped at pass 1 or 2. The rest comes after.
- **A gate between passes:** a fresh audit and cleanup, which start at once, and you can try it while that work runs. The re-plan follows your try-out below Full. On Full, `qa` tries it and the re-plan goes ahead. Later passes stay an outline until then.
- **The end of pass 1 is "MVP reached"; the end of the last pass is "v1 ready on the test site", not launch.** Going live is your call, whenever you choose.
- **After the MVP, an hourglass:** the shape turns upside down and widens. Each layer adds new features, each in thin, plus a pass on what's already there, the core every time. Same gate between layers.

**In agile terms**, a step is a user story sliced vertically. A slice is the activity its stories belong to. A pass or a layer is an iteration. The gate is the review, the retro and backlog refinement in one. `features.md` is the backlog. "Done means" in `pyramid.md` is the definition of done. Three in flight is the default work-in-progress limit. The kit makes agents follow these rules. [The research behind it](https://github.com/jsmigendevelopment/onRails/blob/main/research/agile-flow.md)

→ [The `pyramid` skill](https://github.com/jsmigendevelopment/onRails/blob/main/.agents/skills/pyramid/SKILL.md)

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

Change it any time with `/automation`. The choice and switches go in `docs/stack.md`. → [Pings, the board and automation](https://github.com/jsmigendevelopment/onRails/blob/main/guide/staying-in-the-loop.md)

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
| [`pr-security`](https://github.com/jsmigendevelopment/onRails/blob/main/.agents/skills/pr-security/SKILL.md) | Risky lane | A fresh agent reads the diff against `docs/security-policy.md`: access, input, injection, secrets, data exposure, dependencies, abuse, money and hidden code. |
| [`qa`](https://github.com/jsmigendevelopment/onRails/blob/main/.agents/skills/qa/SKILL.md) | Normal and risky lanes | A fresh agent checks the preview (or runs the branch locally if there's no preview) in a real browser. It tries to read and delete another user's data with test accounts. |
| Secret scan | TanStack Start merge checks | gitleaks in the local gate (`pnpm check:merge`). The gate reports a skip if both gitleaks and Docker are missing. |
| Agent-file guard | Every pull request | It covers the agents' own rules and the check files (lint, type, test and budget config, check scripts): the list is in [`full.md`](https://github.com/jsmigendevelopment/onRails/blob/main/.agents/skills/automation/references/full.md#the-weakening-review-103). Below Full, such a change can't merge until you add the `human-approved` label. On Full, the guard needs a fresh weakening review to pass. A failing weakening review blocks the merge on every level. |
| Second opinion | Personal data or money | A reviewer from another vendor's model, if you have one. |

### Code rules that fail the build

The rules are in [`AGENTS.md`](https://github.com/jsmigendevelopment/onRails/blob/main/AGENTS.md). In the `tanstack-start` pack, tools enforce the rules they can check. Reviewers also check the tests and the change itself.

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

→ [Code style](https://github.com/jsmigendevelopment/onRails/blob/main/guide/code-style.md) · [App conventions](https://github.com/jsmigendevelopment/onRails/blob/main/guide/app-conventions.md) · [Testing](https://github.com/jsmigendevelopment/onRails/blob/main/guide/testing.md)

### Keys never go through chat

The [`secrets`](https://github.com/jsmigendevelopment/onRails/blob/main/.agents/skills/secrets/SKILL.md) skill lists each variable and comes with 17 [provider guides](https://github.com/jsmigendevelopment/onRails/blob/main/.agents/skills/secrets/providers/). Enter values in an ignored file or a masked prompt. `pnpm connect --dry-run` reports what's set by name only. Rotate any key pasted into chat. [Environments](https://github.com/jsmigendevelopment/onRails/blob/main/guide/environments.md)

### Tests that the skills change behaviour

[`evals/`](https://github.com/jsmigendevelopment/onRails/blob/main/evals/README.md) contains 36 scenarios. The runner schedules 20 by default and lists 16 opt-in scenarios. It runs the same task in Claude Code with and without onRails. A pass means every check succeeds with the kit and at least one fails without it. The paid run, `npm run evals`, is your own call: you run it by hand when you choose to. The build loop never runs it: it runs only `npm run test:evals` (a fake `claude`, no model) and `node evals/run.mjs --dry-run`. See cost controls and model results in [the evals README](https://github.com/jsmigendevelopment/onRails/blob/main/evals/README.md#cost-controls).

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
| [`tanstack-start`](https://github.com/jsmigendevelopment/onRails/blob/main/stacks/tanstack-start/) | Ready | The default web stack on Cloudflare. It runs, tests and builds with no accounts and no keys. Security headers, rate limits, accessibility checks, SEO files and deploys are in from the start. |
| [`monorepo-expo`](https://github.com/jsmigendevelopment/onRails/blob/main/stacks/monorepo-expo/) | Ready | One repo for web and mobile: an Expo app for iOS and Android, the web pack in `apps/web`, and one API contract both follow. |
| [`astro`](https://github.com/jsmigendevelopment/onRails/blob/main/stacks/astro/) | Ready | A static content site for blogs, marketing pages, portfolios and docs. Astro builds typed Markdown and MDX into HTML, served from Cloudflare Workers, with an RSS feed, a sitemap and swappable design-token themes. |
| [`electron`](https://github.com/jsmigendevelopment/onRails/blob/main/stacks/electron/) · [`electron-desktop`](https://github.com/jsmigendevelopment/onRails/blob/main/stacks/electron-desktop/PACK.md) | Ready | A Windows and macOS desktop app: separate main, preload and renderer, a sandboxed renderer with no Node, IPC checked with schemas, a strict CSP, and a local gate with Playwright for Electron. Signing and auto-update need your own certificates. `electron-desktop` is the old stub name and only points to `electron`. |
| [`go-service`](https://github.com/jsmigendevelopment/onRails/blob/main/stacks/go-service/) | Ready | A Go service and CLI in one binary: an HTTP API under `/api/v1`, one example module from route to repository, SQLite through a pure-Go driver, the kit's error envelope, and `make check` with a lint that keeps SQL in the repository layer. |
| [`python-fastapi`](https://github.com/jsmigendevelopment/onRails/blob/main/stacks/python-fastapi/PACK.md) · [`unity`](https://github.com/jsmigendevelopment/onRails/blob/main/stacks/unity/PACK.md) | Stub | Researched and fact-checked in 2026-11. Not built yet. The agent builds the starter in your project from `PACK.md`. |

No pack for your stack? The agent sets up the same things by hand, and below Full it offers to save the result as a new pack.

Go has [code style](https://github.com/jsmigendevelopment/onRails/blob/main/guide/code-style-go.md) and [app conventions](https://github.com/jsmigendevelopment/onRails/blob/main/guide/app-conventions-go.md) guides and the `go-service` starter pack.

The `tanstack-start` pack has 7 optional **add-ons**. The tech grill offers them as needed below Full and takes the recommended picks on Full. Add-ons that need keys stay off until they're set. The app still builds.

| Add-on | Adds | Lane |
|---|---|---|
| [`analytics`](https://github.com/jsmigendevelopment/onRails/blob/main/stacks/tanstack-start-addons/analytics/ADDON.md) | Cloudflare Web Analytics | tiny |
| [`sentry`](https://github.com/jsmigendevelopment/onRails/blob/main/stacks/tanstack-start-addons/sentry/ADDON.md) | Error reports from the server and the browser | normal, or risky if your risk dial treats a new data processor as risky |
| [`jobs`](https://github.com/jsmigendevelopment/onRails/blob/main/stacks/tanstack-start-addons/jobs/ADDON.md) | Background jobs and schedules | normal |
| [`email-resend`](https://github.com/jsmigendevelopment/onRails/blob/main/stacks/tanstack-start-addons/email-resend/ADDON.md) | Sending email through Resend | risky |
| [`stripe`](https://github.com/jsmigendevelopment/onRails/blob/main/stacks/tanstack-start-addons/stripe/ADDON.md) | Checkout, the customer portal and a signed webhook, in test mode | risky |
| [`r2-uploads`](https://github.com/jsmigendevelopment/onRails/blob/main/stacks/tanstack-start-addons/r2-uploads/ADDON.md) | File uploads to Cloudflare R2, scoped to the owner | risky |
| [`database-supabase`](https://github.com/jsmigendevelopment/onRails/blob/main/stacks/tanstack-start-addons/database-supabase/ADDON.md) | A move from D1 to Supabase Postgres | risky |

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

→ [Job-by-job table](https://github.com/jsmigendevelopment/onRails/blob/main/guide/cheat-sheet.md#-model-routing) · [The `routing` skill](https://github.com/jsmigendevelopment/onRails/blob/main/.agents/skills/routing/SKILL.md)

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

→ [Step by step, and how to review it as one pull request](https://github.com/jsmigendevelopment/onRails/blob/main/guide/add-to-existing-app.md). Use `/join`, or run `npx onrails init` in the repo first.

## 📚 Guides

<img src="https://raw.githubusercontent.com/jsmigendevelopment/onRails/main/assets/cheat-sheet-dark.svg" alt="Cheat sheet: /idea for a new app, /join for a repo that needs setup, /back to resume work and /afk to step away. In Codex, use $ instead of /." width="960">

| Guide | What's in it |
|---|---|
| 📄 [**Cheat sheet**](https://github.com/jsmigendevelopment/onRails/blob/main/guide/cheat-sheet.md) | The commands, trigger phrases, the routing table, the dials and lanes |
| [Add it to an existing app](https://github.com/jsmigendevelopment/onRails/blob/main/guide/add-to-existing-app.md) | What `init` keeps, what `/join` asks, how to review it |
| [Staying in the loop](https://github.com/jsmigendevelopment/onRails/blob/main/guide/staying-in-the-loop.md) | When agents ping you, the board, the automation levels |
| [Environments](https://github.com/jsmigendevelopment/onRails/blob/main/guide/environments.md) | Local, test, preview and production. Where each key lives. |
| [Code style](https://github.com/jsmigendevelopment/onRails/blob/main/guide/code-style.md) · [App conventions](https://github.com/jsmigendevelopment/onRails/blob/main/guide/app-conventions.md) · [Testing](https://github.com/jsmigendevelopment/onRails/blob/main/guide/testing.md) | The rules the builders follow, with the reason for each |
| [Principles](https://github.com/jsmigendevelopment/onRails/blob/main/guide/principles.md) · [Evidence](https://github.com/jsmigendevelopment/onRails/blob/main/guide/evidence.md) | The 10 ideas behind the kit, and the tests behind them |
| [Plugin plan](https://github.com/jsmigendevelopment/onRails/blob/main/research/plugin-plan.md) | Why the plugin works the way it does |
| [Research](https://github.com/jsmigendevelopment/onRails/blob/main/research/README.md) | [Foundations](https://github.com/jsmigendevelopment/onRails/blob/main/research/foundations.md) · [Platform packs](https://github.com/jsmigendevelopment/onRails/blob/main/research/platform-packs.md) · [Electron](https://github.com/jsmigendevelopment/onRails/blob/main/research/electron-pack.md) · [Authorization](https://github.com/jsmigendevelopment/onRails/blob/main/research/authorization.md) · [Agile flow](https://github.com/jsmigendevelopment/onRails/blob/main/research/agile-flow.md) |

### What’s in this repo

```
AGENTS.md                  ← rules every agent follows, every session (Codex + Claude)
CLAUDE.md                  ← one line: @AGENTS.md
.agents/skills/            ← the 24 skills, master copy (Codex reads this)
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
| **Planning** (4) | `secrets` · `research` · `issues` · `routing` |
| **The loop** (10) | `coordinate` · `build` · `diagnose` · `pr-review` · `pr-security` · `qa` · `test-by-hand-as-the-user` · `ask` · `automation` · `retro` |
| **Know-how**, named in issues (2) | `dependencies` · `writing-for-agents` |
| **Stack packs** (2) | `stack-tanstack-start` · `stack-monorepo-expo` |

Issues name [reference docs](https://github.com/jsmigendevelopment/onRails/blob/main/.agents/docs/README.md) separately on their `Docs:` line.

## 🤝 Contributing

Fixes and clearer words are welcome. To keep the kit small, a new skill, pack or add-on needs an issue and a maintainer's go-ahead first. [CONTRIBUTING.md](https://github.com/jsmigendevelopment/onRails/blob/main/CONTRIBUTING.md) · [Code of conduct](https://github.com/jsmigendevelopment/onRails/blob/main/CODE_OF_CONDUCT.md) · [Changelog](https://github.com/jsmigendevelopment/onRails/blob/main/CHANGELOG.md)

Report security problems privately. [SECURITY.md](https://github.com/jsmigendevelopment/onRails/blob/main/SECURITY.md)

## 🙏 Credits

| Who | What onRails took |
|---|---|
| **Matt Pocock** ([his video](https://www.youtube.com/watch?v=4DhcSPkEbwI) · [his skills](https://github.com/mattpocock/skills)) | The "grill me" interview (his [`grill-me`](https://github.com/mattpocock/skills/tree/main/skills/productivity/grill-me) skill), the push to do test-driven development with AI (his [`tdd`](https://github.com/mattpocock/skills/tree/main/skills/engineering/tdd) skill), and the skills adapted from his: `diagnose` (from [`diagnosing-bugs`](https://github.com/mattpocock/skills/tree/main/skills/engineering/diagnosing-bugs)), the red, green, refactor loop in `build`, the retro in `/back` and `/afk` (from [`retro`](https://github.com/mattpocock/skills/tree/main/skills/engineering/retro)) and `writing-for-agents` (from [`writing-for-agents`](https://github.com/mattpocock/skills/tree/main/skills/productivity/writing-for-agents)). MIT, see [NOTICE](https://github.com/jsmigendevelopment/onRails/blob/main/NOTICE) |
| **Andy Hunt and Dave Thomas,** [*The Pragmatic Programmer*](https://pragprog.com/titles/tpp20/) | Tracer bullets: thin slices that run end to end, the idea behind the pyramid |
| **Kent Beck,** *Test-Driven Development: By Example* | Write the failing test first |
| **[Code with Antonio](https://www.youtube.com/@codewithantonio)** | Feature modules with views, sections and components |
| **[Ruby on Rails](https://rubyonrails.org/)** | Conventions over configuration, generators, and the name |
| **Google's [Zanzibar paper](https://www.usenix.org/conference/atc19/presentation/pang)** | Permissions by relationship |
| **TanStack, Clerk and Cloudflare** | Their own agent prompts, quoted and dated in the recipes and walkthroughs |

## 📜 Licence

[MIT](https://github.com/jsmigendevelopment/onRails/blob/main/LICENSE). Use it, change it, ship with it.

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

---

# CLI reference

Needs Node 22 or newer. No dependencies, and works offline: each CLI version carries one kit version.

### Use it

In your project folder:

```bash
npx onrails init
```

At the end it asks: **Start Claude Code here now with /idea? (Y/n)**. Say yes and your terminal becomes that session, with `/idea` already typed. It's `/join` when the folder already has files other than a README, licence, `.gitignore` or `.git`. With both Claude Code and Codex installed, it asks which; Codex gets `$idea` or `$join`. It asks only in a real terminal, never in CI or when piped. `--start` starts with no question (Claude Code if you have both), `--no-start` never starts. It finds `claude` and `codex` with the same `PATH` search as `update --all` (below) and starts the full path it found, with no shell (on Windows a `.cmd` shim through `cmd.exe`), so a copy in the project, its `node_modules/.bin` or a relative `PATH` entry never starts. Found only there, or in a place it would refuse to start from (a Windows `.cmd` in a folder whose name holds `%`), it counts as not installed. Using the desktop app or an IDE instead? Open the folder there, start a new session and type the command. In Codex, mark the project as trusted when it asks.

| Command | What it does |
|---|---|
| `npx onrails init [dir]` | Installs the kit: `AGENTS.md`, `CLAUDE.md`, `.agents/skills/`, `.claude/`, `.codex/` and `.github/ISSUE_TEMPLATE/`. Writes `.onrails.json`, a record of what it installed. Then offers to start a session (`--start`, `--no-start`). |
| `npx onrails init --global` | Copies only the four entry skills (`idea`, `join`, `back`, `afk`) to `~/.claude/skills` (Claude Code) and `~/.agents/skills` (Codex), so `/idea` works in any folder before the kit is there. Never overwrites: a file you changed keeps yours, and the kit's copy goes next to it as `.onrails-new`. In Claude Code your personal copy runs instead of a project's copy with the same name, so keep them in step. The [plugin](https://github.com/jsmigendevelopment/onRails#install-as-a-plugin) is the recommended way now; use one or the other. |
| `npx onrails@latest update [--dry-run] [--yes] [--remove-workflows]` | Updates to the newest kit. Files you haven't touched are replaced, files you changed are kept, new kit files are added, and files dropped from the kit are deleted if you never changed them, except a workflow in `.github/workflows/`: an older kit's record of one never deletes it. It is kept and listed, and only `--remove-workflows` deletes it. `--dry-run` shows the plan and writes nothing. A repo on Full automation coming from a kit before 0.7.0 is told so. A repo on `ci = "local"` that still has files in `.github/workflows/` then gets the list of what `npx onrails ci local` would remove, and nothing else: the workflows stay, and `update` still exits 0. With `--remove-workflows` it runs `ci local --remove-workflows` as below, and `--yes` also answers that command's question below Full, so it turns Actions off and opens that pull request. `--yes` renames a kit record that still has its old name (see [Moving from ai-dev-workflow](#moving-from-ai-dev-workflow)). |
| `npx onrails@latest update [dir] --all [--dry-run] [--yes]` | Brings everything to the latest, in order: (1) the onRails plugin, with `claude plugin marketplace update onrails` then `claude plugin update core@onrails` for Claude Code and `codex plugin marketplace upgrade onrails` for Codex, only for a tool whose plugin is installed, each run by the full path found on `PATH` with no shell (on Windows a `.cmd` shim, such as an npm-installed `claude`, runs through `cmd.exe` by its full path). The `PATH` search skips relative entries, entries whose real path is inside the project or the current folder, and every `node_modules/.bin` (npx puts the project's first), so a `claude` the project ships never runs. The project is the nearest folder at or above `dir` that has `.onrails.json`, so a run from a subfolder works the same: the project kit step and `doctor` use it. The nearest such folder at or above the current folder only has its tools skipped; its kit is not updated. A filesystem root never counts as the project or the current folder, and neither do the home folder and a folder that holds it (`/home`) unless it has `.onrails.json`, so `~/.local/bin` is searched when you run it from `~`. A project that holds `HOME` is still a project, so its tools are skipped; when `~` itself is an onRails project, every tool folder under it is skipped. A tool found only in a skipped entry is named as that (`claude found only inside this project, not run`). When `~` is the project, the message adds its path and the commands to run by hand if it is yours; anywhere else it says a project can ship its own, with no command. On Windows a `.cmd` path that holds `%` is refused, since `cmd.exe` expands it even inside quotes. On Windows `NoDefaultCurrentDirectoryInExePath=1` is set for every command `update --all`, `doctor --fix` and `init --start` start, so the agent session `init --start` opens, and what it runs, inherit it; (2) the global entry skills, when `init --global` was used, the same way `init --global` copies them; (3) this project's kit, as `update` does, when the folder is in an onRails project (else it says it skipped it); (4) `doctor`. Then a summary of each part's version before and after, and what's left, such as `/reload-plugins` in Claude Code. A failed plugin command is shown and ends that tool's steps; the rest still run, and the exit code is 1. `--dry-run` prints the plan and runs nothing. It never bumps, tags or publishes a version. In Claude Code or Codex, the [`/update`](https://github.com/jsmigendevelopment/onRails/blob/main/.agents/skills/update/SKILL.md) command (`$update`) runs `npx onrails@latest update --all` for you, from a temp folder outside the project, with the project's path. A part that fails is shown as FAILED; `doctor` and the summary still run, and the exit code is 1. Plain `update` still updates only the project. |
| `npx onrails doctor` | Checks Node, git, `gh` and its sign-in, pnpm, Claude Code or Codex, the kit and its version (a repo on Full automation with a kit before 0.7.0 gets an ✗: those kits still stop for gates that Full and your decisions lift), `AGENTS.md`, that `.agents/skills` and `.claude/skills` match, `docs/state.md`, that `.env.example` names every variable in `.env.local`, the Playwright Chromium (when the project uses `@playwright/test`) and wrangler and its sign-in (when there's a `wrangler.jsonc`), that your global entry skills (from `init --global`) match this CLI's kit, and whether the onRails plugin is installed (Claude Code or Codex) and matches the project's kit version, that each account's config folder in the profile's `[accounts]` exists, and, on `ci = "local"`, that the repo has no files in `.github/workflows/` and, for a github.com remote, that Actions is off (`gh api repos/<owner>/<repo>/actions/permissions`); either one gets `npx onrails ci local` as a preview of the optional removal (it removes nothing without `--remove-workflows`). It reads local install records only, and never looks inside an account's folder. Each problem gets a one-line fix. Every tool `doctor` and `doctor --fix` run, including the background-process check's `git` and `ps` (`powershell.exe` on Windows), is found with the `PATH` search `update --all` uses (no relative entries, nothing inside the project or the current folder, no `node_modules/.bin`; on Windows only `PATHEXT` names, such as `claude.cmd`) and run by its full path with no shell (on Windows a `.cmd` shim through `cmd.exe` by its full path), so a tool the project ships never runs. A tool found only there counts as not installed, and its row says where it was found. So the wrangler sign-in is checked only with a wrangler installed outside the project; otherwise `doctor` says to run `pnpm exec wrangler whoami` yourself. |
| `npx onrails release-review --from <kit dir> [--to <kit dir>] [--json] [project dir...]` | Reviews a kit release once for every installation (#3619). `--from` is the `kit/` folder of the release the projects are on (from `npm pack onrails@<version>`); `--to` defaults to this CLI's kit. Each release is keyed by the sha256 of its bytes, re-read from the files, never by its version label, so a rebuilt release under the same version is a new comparison. It prints each changed path once. A `.claude/skills` mirror, and in a source checkout each declared copy in `scripts/sync-copies.mjs`, folds under its source only when the target release shows it byte-identical to it. A copy that changed alone, a copy removed while its source stays, or a bundled file whose bytes don't match the kit's manifest stays listed and fails verification. Then, for each project dir, its own exceptions from the normal update planner: local edits, alternative files (`AGENTS.onrails.md`), files it removed (and whether update adds them back), held workflows and refused paths. A project installed from another release fails verification. It writes nothing, `.onrails.json` included. `--json` prints the whole review. Exit 0 verified, 1 not, 2 on a usage problem. |
| `npx onrails ci local [dir] [--dry-run | --remove-workflows] [--yes]` | Moves the repo off GitHub Actions (no Actions, #98), only when you pass `--remove-workflows`. Without it the command changes nothing, lists each file its pull request would remove, one per line as a quoted string (a tab is `\t`, a backslash is `\\`, a byte that isn't UTF-8 is `\xNN`, so two names never print alike), and exits 1. That listing reads only the objects the clone already has: in a partial clone it fetches nothing, and a missing object is named with exit 1. With `--remove-workflows`, first it turns Actions off for the repo (`PUT /repos/<owner>/<repo>/actions/permissions` with `enabled=false`), so the issue and pull request it opens next can't start a workflow, and nothing queues or bills. Then it opens an issue and a pull request on `fix/<n>-no-actions` from the default branch that removes `.github/workflows/` and writes `ci = "local"` to `docs/stack.md`. The commit is made in a temp worktree, so your checkout isn't touched. A Ctrl-C, or a SIGINT or SIGTERM sent to the command alone, stops it before its next step and removes that worktree too; it exits with 128 plus the signal's number, with no failure line for the step it skipped. `update` and `update --all` end with that same code and run nothing after it (no `doctor`); any other `ci local` result leaves `update`'s exit code alone. If `.github`, `.github/workflows`, `docs` or `docs/stack.md` is a symlink on the default branch, or can't be read (say `.github` is a file), or `docs/stack.md` is a folder, it stops before it deletes or writes anything, and opens nothing. Once the branch is pushed, the local copy of it is deleted; if the push fails, it is kept and the command says so. If GitHub refuses to turn Actions off (it needs admin rights), it stops there and opens nothing. On Full automation it asks nothing; on other levels it asks once, and `--yes` answers. `--dry-run` lists the default branch's workflow files it would remove (from git's copy, `origin/HEAD`, as last fetched) and the API call it would make, and changes nothing. Needs `gh` signed in and a github.com `origin`. |
| `onrails preflight [dir] [--record\|--record-local] [--if-changed] [--json] [--mark-read] [--model <id>] [--effort <level>] [--tool <name>]` | For agents. `doctor` checks your terminal; this checks the agent's own sandbox, which has other permissions. It probes repo write, `.git` write, the package registry, GitHub, loopback, a browser (when the tests use Playwright), Node and the package manager, and prints one table. Under the table it warns, without failing, when a repo on `ci = "local"` has files in `.github/workflows/` or, once the repo is read, Actions on, and says that nothing removes them and removal is optional. Each failure gets a ladder: a workaround in the sandbox, one command outside it, the environment tools, and you last, in one message. `--record` writes the result to `docs/state.md`. `--record-local` keeps it under `~/.onrails/preflight/` for this checkout. `--if-changed` skips the probes when the selected record passed and the sandbox still matches. The kit ships the same script: `node .agents/skills/ask/scripts/preflight.mjs`. Run that, or a globally installed `onrails` by its absolute path, never through `npx` before the repo has been read (`--mark-read`): npx changes `PATH` and which `onrails` runs, in ways the repo can steer. |
| `npx onrails ps [dir] [--json]` | Lists every background process an agent started through the process registry: its id, age, owner session and whether that session is still alive, CPU, memory, why it runs and when it should stop. Stale ones (their session is gone, or they're past their time or their pause) are marked. It reads the project's `.onrails/procs.json` (shared by its worktrees and ignored by git), `~/.onrails/procs.json` and every project registry listed in `~/.onrails/procs-index.json`. The kit ships the same script for agents and the session hooks: `node .agents/skills/ask/scripts/procs.mjs`. |
| `npx onrails ps [dir] --stop <id\|all\|stale\|pid> [--yes]` | Stops them: TERM to the process group (on Windows, `taskkill /T`), then KILL (`/F`) after 5 seconds, to the group's other members too if its leader has gone. Before any signal it checks each record: a PID above 1 that isn't itself, its parent or the agent, a start time that matches the live process (a record with none is never used), and, for a group signal, a process that leads its own group, in a group that holds none of those three. A PID the system gave to another program is left alone. A PID the registry didn't record, or one another session started that is live or has no agent recorded, gets a `[y/N]` question first; `--yes` answers it. A registry that git tracks (or that git can't answer for), that another user owns or can write, whose folder or logs folder another user owns or can write (only `~/.onrails` may be group-writable, never world-writable), or that is a symlink or not a plain file is never read or written. The file is checked and read through one open file, and so is the index. An index entry must be the registry of a git repo the user owns, whose root others can't write: the group only when the root has the sticky bit or the group is the user's own, with no one else in it, and the root has no ACL (on Linux, asked of `getfacl` or GNU `ls`; anything unclear counts as one). Every folder on the way to the repo root (or to the home folder, for `~/.onrails` and the index), from the filesystem root down, and each symlink on the way, must be yours or root's, and no one else may write a folder there (a sticky folder, such as `/tmp`, aside; the group under the repo root's rule). On Linux each of those folders must be on a file system whose ACLs `getfacl` shows (ext4, xfs, btrfs and the like), so a repo on NFS or on WSL's `/mnt/c` is never read, and `ps` and `doctor` say where to keep it. A registry of yours that others can write (one written at `0664` before this check) is refused with the `chmod 600` that fixes it, its records are kept, and `ps` and `doctor` name it with that line. An index written at `0664` before this check is named the same way, and the next write keeps its entries. `ps` without `--stop` only reads. |
| `npx onrails doctor --fix [--yes] [--dry-run]` | Offers a fix for each problem and runs it only after you type `y` (`--yes` says yes to all, `--dry-run` only prints the plan). See [What `doctor --fix` does](#what-doctor---fix-does). |
| `npx onrails accounts [dir]` | Lists the accounts in the profile's `[accounts]` (the project's `docs/profile.toml`, else yours): label, tool, config folder and whether it exists, projects and jobs. Accounts are a fixed split by job or project, set by you. |
| `npx onrails map [dir]` | Writes `docs/map.generated.md` (#709, the first step of #114): one row per module with its file count and lines of code (the non-blank lines of its `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs` and `.cjs` files), who imports whom, every import cycle, and every sideways import between feature modules. A module is a folder in `src/modules/`; with no `src/modules/`, each folder in `src/` is one. Code in `src/` outside any module is `(root)`, which is never part of a cycle. It follows a relative path, an `@/` path (`src/`), `export ... from`, `require()` and `import()` with a plain string, by a built-in scan with no dependency: a path set in `tsconfig`, an import built from a variable and a re-export through another package are not followed. It skips `node_modules`, `dist`, `build`, `coverage`, hidden folders, `.gen.` files and links: a link is never followed, so nothing outside `dir` is read, and a `src/` that is itself a link stops the run with exit 1 and writes nothing (a linked `src/modules/` is just not a module folder). The file is sorted, with no dates and no absolute paths, so a second run with no change writes the same bytes. `dir` defaults to this folder; with no `src/` it writes a map that says so. It reads source files and writes only that one file, and exits 1 without writing when `docs/` or `docs/map.generated.md` is a link. |
| `npx onrails brain index [dir] [--rev <commit>] [--against <commit>] [--dry-run] [--json]` | Writes the project brain's private index to `.onrails/brain/index.json` (#2437, part of #2392) and prints what changed since the last one. The brain is `docs/cto/map.md`, `docs/cto/contracts.json`, `docs/cto/traps.md`, `docs/research-digest.md` and `docs/decisions/`. Each `## ` section of the three Markdown files is a claim (`map:<slug>`, `trap:<slug>`, `digest:<slug>`), each contract a `contract:<id>`, each decision file a `decision:<id>`, and each contract consumer that is a repo path a `file:<path>`. Every topic has its path, a sha256 hash, the commit that last changed it and what it cites (`decision <id>`, `contract:<id>`). A catalogue entry that can't be read is `unavailable`, never absent. Each `Replaces decision <id>` sets the older decision to `replaced`, or to `active-in-part` with the part replaced and the part kept, so a new decision reconciles an older one whose file did not change. Against the previous index it lists topics added, changed, removed and moved (same hash, new id), the rules to reconcile (each new or changed decision that replaces another, with the replaced rule), and stale marks: a claim that cites a changed, removed, moved or re-statused topic, and every consumer of a contract whose signature changed. A mark stays until the marked topic itself changes. The first run is a baseline with nothing stale. `--rev` indexes a commit instead of the working tree; `--against` compares with an index built from that commit instead of the saved one, so `--rev <merge> --against <merge>^1 --dry-run` replays a merge. `--dry-run` writes nothing; `--json` prints the run report. It runs only `git` and reads files: no network and no model call (the report's `model_calls` is always 0), and the same inputs give the same bytes. A new `.onrails/` folder gets a `.gitignore` of `*`; it exits 1 without writing when `.onrails`, `.onrails/brain` or the index is a link, or git tracks a file in `.onrails/brain`. |
| `npx onrails claim <take\|beat\|check\|release> <owner/repo> <number> --holder <id> [--lease <seconds>] [--sha <sha>] [--dir <folder>]` | One live job per PR or issue (#2430). A claim is keyed by repo and number, never by head SHA, so a job that pushes a new head mid-run keeps it and a second lane can't start a fix or review on the same PR. Run `take` before the first model turn, `beat` inside the lease (600 seconds by default, `--lease` to change it) and `check` right before a push. A claim that stops beating past its lease is free: the next `take` from one other lane takes it over, and the dead job's `beat` and `check` then say it lost the claim. When lanes race, exactly one wins: the claim file is made with an exclusive create, and a takeover goes through a one-winner token named after the expired claim. `take` by the holder renews it; `release` frees only the caller's own claim. `--sha` is recorded for the reader, never used as the key. Claims live in `~/.onrails/claims/<owner>__<repo>/<number>.json` (`--dir` for another folder) and work across lanes on one machine; no GitHub call. Exit 0 when the holder holds (or released) it, 1 when refused or lost, 2 on a usage problem. |
| `npx onrails config get <section.key> [dir]` | Prints the value a setting resolves to and which layer it came from (#708, the first step of #124): `private (personal)`. The layers, first match wins: `project` (`<dir>/docs/profile.toml`), `personal` (`~/.onrails/profile.toml`) and `kit default` (the kit's profile template). A layer whose file is missing is skipped, and so is a blank value (`name = ""`), which means not set. Name the setting as `section.key`, e.g. `defaults.risk_dial`. It reads `key = "text"`, `true`/`false` and whole numbers inside a `[section]`; an array, an inline table, a multi-line string or a table inside a table (`[me.signature]`) is not read, and a setting the project writes in such a form is reported, not answered from a lower layer. Lines inside a multi-line string or a multi-line array are skipped, so a `[section]` or `key = ...` there is never taken for a real one. A quoted key or header and a dotted key are not read yet, and `+5` prints as `+5`. A name with a token, key, password, secret, credential, bearer, pat, dsn, webhook, private, sk, cred, pwd, pass, passcode, jwt, cookie, otp, hmac, salt, cert or pem in it, or one of the pairs auth header, database url and connection string (`ntfy_token`, `api_key`, `[secrets]`, `webhook_url`, `smtp_pass`, `database_url`) prints nothing, even when it is set: read the file yourself. The plural counts too (`tokens`, `keys`), and so does a word glued to a longer one (`authtoken`, `secretkey`, `clientsecret`); `key` and the short words count only as whole words, so `auth`, `monkey` and `path` stay readable. As a second layer, a value that starts like a credential (`sk-`, `sk_live`, `sk_test_`, `pk_live_`, `rk_live_`, `whsec_`, `ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_`, `github_pat_`, `glpat-`, `npm_`, `xox`, `xapp-`, `AKIA`, `ASIA`, `AIza`, `-----BEGIN`), holds a JWT (`eyJ...`.`...`.`...`) or a Slack hook URL (`hooks.slack.com/services/`), or is a URL with a password (`scheme://user:pw@host`; it is refused, not masked) is refused the same way under any name, and never printed. The same goes for a value that starts `Bearer `, `Basic ` or `ya29.`, for a login with no scheme (`user:pw@host`; `mailto:me@example.test` still reads), for `Bearer` or `Basic` followed by white space and more anywhere in a value (`Authorization: Bearer abc`, any case, a tab too), for a URL whose password holds a raw `/` (`mysql://root:pa/ss@host/db`; digits and a `/` before an `@` are a port, and so still read, only for `http`, `https`, `ws`, `wss` and `ftp`: `https://host:8443/a@b` reads, `mysql://u:123/x@h` does not), for a secret-looking name followed by `=` or `:` and a value (`password=hunter2`, `api_key=abc123`), for a URL whose user name (`https://<token>@host/o/r.git`), host label, path piece, bare query (`/?<token>`), fragment or query value is a 20 character token or whose query or path key is a secret word (`?token=`, `?key=`), for a known key start (`ghp_`, `sk-`, `AKIA`, `xox`...) anywhere in a value at a word boundary (`use ghp_... here`) and for `token`, `apikey` or `Authorization:` followed by a 20 character token, and for any other one-token value of 20 or more characters that mixes letters and digits (so a key format that isn't listed, such as `SG.`, `shpat_`, `hf_`, `pypi-` or `tskey-`, is caught too, and so is a dated one-token model id such as `claude-opus-4-5-20251101`; that is the safe side). The names `pw`, `pswd`, `pin`, `totp`, `seed` and `mnemonic` count as whole words, a word that ends in `pass`, `pw`, `pswd` or `pin` and is longer (`userpass`, `adminpass`, `dbpw`, `userpswd`, `userpin`) counts too, and so does a number after a secret word (`key1`, `pass2`, `pw1`); the names `authorization`, `auth_code`, `session_id`, `signature`, `db_url`, `redis_url`, `connstr`, `recovery_code` and the glued `masterkey`, `adminkey`, `awskey`, `privkey`, `passw0rd`, `keyfile` count too, while `passage`, `passive` and `spin` stay readable; the upper-case `PASSW0RD` is refused like `passw0rd`, and a text value over 2,000 characters is refused before any check runs, so a huge value cannot stall the command (#740). A `\"""` inside a multi-line string does not end it (#733). When no layer has a value it exits 1 with one line on stderr that names the setting, and prints nothing on stdout; a name that isn't `section.key` exits 2. `dir` defaults to this folder. It only reads, and never changes a profile. |
| `npx onrails config show --resolved [dir]` | Prints every setting, one per line as `section.key = value  # layer`, sorted by section, from the same layers as `config get` (#1457): `project`, `personal` and `kit default`, first match wins. A setting whose name or value looks like a token, key or secret, by the same rules as `config get`, prints `(hidden: looks like a token, key or secret)` in place of its value, and one in a form it doesn't read prints `(a form config doesn't read)`. `--resolved` is required: without it the command exits 2. `dir` defaults to this folder. It only reads, and never changes a profile. |
| `npx onrails signature [--theme professional\|personal] [--style full\|compact] [--markdown] [--write <file>]` | Prints your README signature from `[me.signature]` in the profile (the project's `docs/profile.toml`, else yours). `--theme personal` puts `[me.signature.personal]` on top. `--style compact` makes it one line. `--markdown` prints plain Markdown instead of HTML. `--write README.md` keeps the signature as the file's ending. It writes the block between `<!-- onrails:signature start -->` and `<!-- onrails:signature end sha256=<hex> -->`, the sha256 of the block, or adds `---` and the block at the end, so running it again changes nothing. A later run replaces the block when the end marker is the last non-blank line (markers count only as whole lines at column 0, outside fenced code) and the block's sha256 matches, or, for an end marker with no sha256, when the block equals a render of the current profile in any theme, style or mode. Anything else between the markers is refused. It keeps the file's line endings. A lone marker, two pairs, a reversed pair, text after the end marker or a code fence left open at the end is refused. Every key must have its type: strings, sizes from 1 to 512, `links` as `{ label, url }` strings. Unknown, dotted and duplicate keys, `[[me.signature.links]]` and `me = { signature = .. }` are refused. Values are allowlisted in every mode: URLs are plain `https://` with a lowercase host and a path (no port, query, fragment, `%`, `&` or `@`); text is normalized to NFC and holds only letters, numbers, emoji (skin tones, joined emoji, keycaps and flags too), single spaces and `. , ! ? ' ’ - – : ; ( ) & +`, with no combining mark left over, no invisible filler, and no email, `mailto:`, bare `scheme:` or `www.`. A colon before a space or at the end ("Builder: web apps", "Note:") is fine. A full stop needs a space after it or must end the value, so `example.com`, `Node.js` and `2.0` are refused, except in a link label. Escaping (HTML, and Markdown with `--markdown`) stays as a second layer. `mark_dark` is checked but not used yet. Exit codes: 1 a refused value or markers (nothing is written), 2 bad flags, 3 no `[me.signature]` (it says how to add one). |
| `npx onrails profile init [--yes]` | Makes your personal profile, `~/.onrails/profile.toml`, from the kit's template: asks for your GitHub owner, plan (free, team or enterprise), naming style, models per tier and whether you type or use voice to text (kept as `[me] input`, and not copied into projects), with defaults. Asks before replacing one you have (`--yes` takes the defaults and never replaces). |
| `npx onrails profile show [--file]` | Prints every setting for this folder, its value and its layer, as `config show --resolved` does. `--file` prints your profile file, `~/.onrails/profile.toml`, as it is, under a line with its path; with no profile yet it says to run `npx onrails profile init` and exits 1. |
| `npx onrails profile copy [dir]` | Copies your profile into `<dir>/docs/profile.toml`, asking before replacing a different one. `init` does this too when the project has none. |
| `npx onrails research-library init <dir>` | Copies the kit's template research library into `<dir>`, made if it's missing, and prints the next steps: commit it (with `git init` first when the folder was new or empty), make it a private GitHub repo with `gh repo create <owner>/<name> --private`, and set `library` and `library_path` under `[research]` in `~/.onrails/profile.toml` (see the [`research` skill](https://github.com/jsmigendevelopment/onRails/blob/main/.agents/skills/research/SKILL.md)). It never overwrites: a folder that already has `research-library.json`, or any of the template's files, is refused, nothing is copied and it exits 1. No `<dir>` exits 2. |
| `npx onrails lesson check <file> [--project <dir>]` | Checks a kit lesson record (JSON) against a closed allowlist (#321): exactly the keys `kit_version`, `component`, `category`, `tool`, `model_family`, `automation`, `cost` (`extra_runs`, `hours_stuck`), `lesson`, `suggested_fix` and `repo_key`, each from a fixed list. `component` is a skill, script, hook or template name from this CLI's own kit manifest, or `unknown`. `repo_key` is 64 lowercase hex characters. `lesson` and `suggested_fix` are one sentence of at most 200 characters, each word from the kit glossary or a list of common English words (`cli/src/lesson-words.mjs`, decision 321-1) or the literal `[detail]`, with no path, URL, email, `@name`, `#number`, run of three digits, backtick, quote mark or code-like token. Exit 0 accepted, 1 refused (one line per error, the field and the rule, never the refused text), 2 bad usage. It also refuses a `lesson`, `suggested_fix` or already refused field that holds a term from the project itself (#322), whole-word, case-blind and in either number (`note` for `notes`, `grants` for `Grant`, `parties` for `party`, `memory` for `Memories`), as `field: contains a project term (<kind>)`, naming the source kind and never the term: the git remote's owner and repo, each `package.json` name, capitalised names and title words (a title's lower-case camelCase name such as `iPhoneSync` too) in `docs/vision.md`, `docs/mvp.md`, `docs/decisions.md` and `docs/decisions/*.md`, `[me]` name and `github_owner` from both `docs/profile.toml` and `~/.onrails/profile.toml`, `git log` author names and emails, domains in tracked files (never a reserved host such as any `example` name, nor a file the kit ships unchanged, nor a host that a stack pack in this CLI's own kit ships in its files, even in a file the project has edited), and variable names in `.env.example` (never one that a stack pack in this CLI's own kit ships in its own `.env.example`, such as `SECURITY_CONTACT`; decision 410-1). A name also gives its parts, split at `-`, `.`, `_`, a camelCase step or a digit, and the parts joined by a hyphen and by a space (`GardenParty` gives `garden`, `party`, `garden-party` and `garden party`). A `.env.example` name or a full host stays whole but gives the spaced and hyphenated forms too (`RIVER_SIGNAL_TOKEN` gives `river signal token`), and any name also matches its letters with spaces or hyphens in other places (`bright paper` for `brightpaper`, `river-signal token`). `issue <n>`, `issue: <n>`, `PR <n>`, `pull <n>` and `pull request <n>` are refused for any number, as `field: contains a project term (issue number)`, without printing the number; a count such as `the issue 3 times` or `3 times out of five` passes (a number, a number word or `the last` after `out of`), but `issue 41 times out` and `issue 41 times out of memory` are refused. A lesson file, or a pipe, over 1 MB is refused after reading at most 1 MB and one byte, as `record: too-large`, and a named pipe with no writer waits for one, as `cat` does (decisions 385-1 and 392-2). Kit glossary words and skill names, and a term whose singular or plural is one, leave that set; a field whose value passed its closed list, such as `tool: claude-code`, is not checked against it (decision 322-1). Any path with a part that holds `.env` or `.envrc` with no letter or digit straight after it (`.env.local`, `.env_local`, `.env~`, `.envrc.private`, `.env.d/`, `prod.env`, `prod.env.local`, `config.env.production`, a name ending in a blank), in any case, is never opened, but for `.env.example` as the last part of a path, spelled exactly so, and not even through a link: a link is followed only to a regular file inside the project, a device or anything else that isn't a regular file is skipped, and each read stops after 1 MB and one byte (decisions 322-1, 392-2, 410-1 and 606-1). `--project` defaults to the current git repo. It only reads local files and local `git`, sends nothing and never changes the record. |
| `npx onrails insights [dir \| --all <folder>] [--since <yyyy-mm-dd>] [--json <file>]` | Prints where onRails wastes time or quality, from the insights records in `<dir>/docs/insights/` (#339): a table of records per repo, review rejections per skill, model and effort (`1 of 3`), fix rounds to merge, wasted check runs and flaky tests, and time per merged pull request. A time, skill, model or effort no record holds prints as `unknown` (the "First job to merge" time, and a review row's skill, model and effort), counts with no record print 0, and a file that is no valid record is skipped and counted. `dir` defaults to the current git repo, found with local `git rev-parse`. `--all <folder>` reads the git repos with `docs/insights/` or `.onrails.json` up to 3 levels under the folder, never through a link, skipping folders that start with a dot and `node_modules`, and not looking inside a repo; it names only those repos. Use it or a `dir`, not both. `--since <yyyy-mm-dd>` leaves out older day folders. `--json <file>` also writes `{ repos, records, numbers }` to that file, creating its missing parent folders, and refuses a file inside `docs/insights/` or a folder. It reads only local files and calls no API; the one file it writes is the `--json` file. Exit 2 on a bad or unknown argument, a bad `--since` date, `--all` together with a `dir`, a `--json` path it refuses or a `--json` file it can't write, no `dir` when the current folder is in no repo, or a `dir` or `--all` folder that is a link, isn't a folder or can't be read. |
| `npx onrails insights --week [<yyyy-Www>] [dir]` | Prints a week's report from the insights records in `<dir>/docs/insights/` (#381): runs per role and model, send-backs by reason per builder model, pull request size against send-backs, and escalations and whether they fixed it. The week is an ISO week in UTC, last full week by default. A number no record holds prints as `unknown`, never an estimate (decision 381-2). `dir` defaults to the current git repo. It only reads local files: it writes nothing and calls no API. Exit 2 on a bad week. |
| `npx onrails runs --pr <n> [--brief] \| --issue <n> \| --day <yyyy-mm-dd> [dir]` | Prints which model did which job (#129), from the job records in the project's `docs/insights/`: one line per run, oldest first, with its time (UTC), job, model, effort, time taken, outcome, and the pull request or issue with its commit. `--pr <n>` gives the pull request's chain (the build, reviews, QA and the merge, with its issue's records from before the pull request), `--issue <n>` the same chain from the issue, and `--day <yyyy-mm-dd>` every run recorded that UTC day. `--brief`, with `--pr` only, prints one line for `/back`: each finished run's job, model, effort and time. A time no record gives is `unknown`, never a guess. Board records are left out, and a file that isn't a valid record is skipped and counted. `dir` defaults to the git repo it runs in, else this folder. It only reads: it writes no file and calls no API. Exit 2 on a bad argument. |
| `npx onrails versions --min <x.y.z> [--repos owner/a,owner/b]` | Prints each repo's kit version from the `.onrails.json` on its default branch, read over `gh api`, against `--min` (#1786): one line per repo to stdout, `ok`, `behind` or `unknown (<why>)`. The list comes from `--repos`, else from `[family] repos` in `~/.onrails/config.toml`. Its output can name private repos, so it writes nothing else. Exit 1 when any repo is behind or unknown, 2 on a usage problem. |
| `npx onrails add <pack> [--force]` | Copies a stack pack (a working starter app) into the project root and prints its next steps. Files you already have are skipped unless you pass `--force`. |
| `npx onrails add --list` | Lists the stack packs. |
| `npx onrails add <pack> --list-addons` | Lists a pack's optional add-ons (for `tanstack-start`: analytics, sentry, email-resend, jobs, stripe, r2-uploads, database-supabase). |
| `npx onrails add <pack>/<addon> [--force]` | Copies an add-on's new files into the project (files you already have are skipped unless you pass `--force`), then prints the rest of its `ADDON.md` apply steps: installs with pinned versions, and small edits to `composition.ts`, `wrangler.jsonc` and friends. |

onRails was called AI-Dev-Workflow before. The old `ai-dev-workflow` and `adw` commands are gone: use `onrails`.

### What `doctor --fix` does

Every command is shown in full before it runs, `sudo` included, and runs only after a yes.

| Problem | Fix |
|---|---|
| git or `gh` missing | Windows: `winget install --id Git.Git` / `GitHub.cli`. macOS: `brew install git` / `gh` (no Homebrew: a link to https://brew.sh). Linux: `sudo apt-get`, `dnf` or `pacman`, whichever you have (no `sudo` as root). |
| pnpm missing | `corepack enable` then `corepack prepare pnpm@latest --activate` (first `npm install -g corepack` if your Node has none). |
| Playwright Chromium missing | `pnpm exec playwright install chromium` in the project (after `pnpm install` if needed). |
| `.claude/skills` differs from `.agents/skills` | Replaces `.claude/skills` with a fresh copy of `.agents/skills`, the master. |
| `.env.example` missing names from `.env.local` | Adds the missing names with no values (creates the file if needed). Values are never printed or copied; they're read only to tell you which are empty. |
| wrangler not in the project | Prints `pnpm add -D wrangler` for you to run (never a global install). |
| Sign-ins (`gh auth login`, `wrangler login`), Claude Code, Codex, Node, the kit | Printed for you to run yourself. The Claude Code and Codex installers change, so they're never run for you. |

### Your own files are safe

- **`AGENTS.md`** already there: the kit's goes in `AGENTS.onrails.md`. Type `/join` and it merges the two.
- **`CLAUDE.md`** already there: kept, with `@AGENTS.md` added on its own line if it's missing.
- **`.claude/settings.json`** already there: kept, with the kit's `permissions.deny` rules added.
- **`.codex/config.toml`** already there: kept. The kit's goes in `.codex/config.onrails.toml`.
- **Any other file** you already have or have changed: kept. The kit's copy goes next to it as `<file>.onrails-new`. Compare the two, keep what you want, and delete the `.onrails-new`.

Commit `.onrails.json`: `update` uses it to tell your changes from the kit's.

### Moving from ai-dev-workflow

Projects and machines set up before the rename keep working. Nothing is deleted without a yes.

| Old name | New name | What happens |
|---|---|---|
| `~/.ai-dev-workflow/` | `~/.onrails/` | While only the old folder exists, the CLI and the kit's scripts read and write it there. Each CLI command (not `doctor`) offers to move it, `[y/N]`; `--yes` moves it. `doctor` reports it, and `doctor --fix` offers the move. |
| `.ai-dev-workflow.json` | `.onrails.json` | Read when the new one is missing. `update` offers to rename it, `[y/N]`; `--yes` renames it. A no keeps writing the old name. |
| `AGENTS.kit.md`, `.codex/config.kit.toml` | `AGENTS.onrails.md`, `.codex/config.onrails.toml` | `update` deletes the old copy if you never changed it and adds the new one. One you edited is kept. `/join` merges either name. |
| `<file>.kit-new` | `<file>.onrails-new` | Left where it is. `update` lists the ones still waiting, and `/join` reads both. |
| `ADW_NOW`, `ADW_NOTIFY_PRINT`, `ADW_THREAD` | `ONRAILS_NOW`, `ONRAILS_NOTIFY_PRINT`, `ONRAILS_THREAD` | The scripts read both. |

### Develop and publish

The kit is copied from the repo into `cli/kit/` (not committed) by `npm run bundle`, which also runs before every `npm pack` and `npm publish`.

```bash
cd cli
npm ci --ignore-scripts
npm run bundle && npm test
npm pack --dry-run      # see what would ship
```

Publishing runs in GitHub Actions on a `v*` tag, with no npm token. [RELEASING.md](https://github.com/jsmigendevelopment/onRails/blob/main/RELEASING.md) has the one-time setup and the steps for each release.
