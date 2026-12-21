# Code style

The owner's preferences, for every stack. `build` follows them, `pr-review` checks them, and a stack pack turns what it can into lint rules. Tests: [testing.md](testing.md). How an app fits together (state, errors, loading, UI layers, the API, issue links): [app-conventions.md](app-conventions.md).

The app has a Go backend? Rules 3, 4, 5, 11, 12, 14 and 15 have a Go version in [code-style-go.md](code-style-go.md), numbered the same.

## What lint should catch

A stack pack turns these into lint rules, so the reviewer judges only what a tool can't. Got a lint finding, or a question about one kind of code? Find it in this table, then read only that rule's section below. Before you write any fix, do rule 1: search the repo for code that already does the job, and reuse it.

| Rule | A tool can check |
|---|---|
| 3 | unused exports, files and dependencies (for example `knip`), `no-console` outside the logger, TODOs without `#<number>` |
| 4 | `no-explicit-any`, `ban-ts-comment` (`@ts-ignore`, `@ts-expect-error`), `eslint-disable` without a description, `as unknown as` |
| 5 | `max-lines` (warn 300, error 500), `max-lines-per-function` (about 60) |
| 6 | arbitrary Tailwind values and raw colour literals outside the token files |
| 11 | `no-empty` for catch blocks, a catch whose error is never used |
| 14 | kebab-case filenames, no deep relative imports, import order, no `index.ts` re-export files |
| 15 | `no-restricted-syntax` for `parseFloat`, `Date.now()`, `new Date()` and `Date.parse` in services; `process.env` outside `lib/env.ts` |

Rules 1, 2, 7, 8, 9, 10, 12 and 13 need judgement. `pr-review` checks them by hand.

## The rules

### 1. Search before you write

Before you add a helper, component or util, search the repo for one that does the job and reuse it. Two helpers that do the same thing are a review finding. Recommending that one replace the other, or a package replace a helper? Check the evidence first, with the `dependencies` skill's `references/replacement-evidence.md`.

**Why:** an AI writes a new helper faster than it finds the old one, so the repo grows three date formatters and each fix lands in one.

### 2. The simplest thing that passes the checks

No new abstraction, layer, factory or generic until a second real use exists. One use gets plain code.

**Why:** an abstraction built for one case guesses at the second, usually wrong. Extract it once the second case shows what the two share.

### 3. No leftover junk

None of these in a pull request:
- unused files, exports or dependencies;
- `console.*` of any kind (use the one logger, `lib/logger.ts`);
- commented-out code;
- a TODO without an issue number (`TODO(#42): ...`).

**Why:** junk makes every reader ask "is this used?" Git keeps old code; an issue keeps the TODO alive.

### 4. No type escape hatches

No `any`, `@ts-ignore`, `@ts-expect-error`, `as unknown as` or `eslint-disable`. When one is truly unavoidable, it gets a comment on the same line or the line above with the reason and an issue number, and the reviewer flags it.

**Why:** each one turns the checker off where the code is hardest. The comment and issue make it a decision someone can revisit.

### 5. Small files and functions

Warn at 300 lines a file; 500 is the hard cap. Keep functions under about 60 lines. Split by responsibility, not line count: a file cut in half at line 250 is worse than one long file.

**Why:** a file with one job is safer to change, and a file an agent can't hold in view is one it edits blind.

### 6. On-design UI only

Use the design tokens and the UI kit's components. No one-off colours, spacing or font sizes, such as `#3b82f6`, `mt-[13px]` or `font-size: 15px`. A new token is a design decision: below Full, ask the person. On Full, add it, record it as "AI pick, not reviewed" and put it in the FYI; the review checks it.

**Why:** one-off values make a UI drift. Tokens keep screens in step and a theme change in one place.

### 7. Verified packages only

Before you install, confirm on the registry that the package exists, is the one you meant (watch for look-alikes, like `reqeusts` for `requests`) and has real downloads, real maintainers and some age. Never install a name you guessed. The `dependencies` skill has the full check.

**Why:** AI models invent package names, and attackers register them with malware that then runs on every machine that installs the app.

### 8. Tests that test something

Tests first for every acceptance check. Strict red/green for bugs and core logic. Test behaviour through the public interface, mock only at the edges, no snapshot tests for logic, and each test must fail without the change. Details: [testing.md](testing.md).

**Why:** a test that can't fail proves nothing, and one tied to internals breaks on every refactor.

### 9. Docs move with the code

A change that makes a doc wrong updates it in the same pull request: `docs/design.md`, `docs/architecture.md`, a README, a module's one-line doc. The reviewer checks.

**Why:** the next agent reads the docs first, and a wrong one sends it the wrong way with full confidence.

### 10. Copy the nearest existing example

Find the closest module, route or test the repo has and match its naming, error handling, file layout and test style. Never free-write a module: copy the nearest one and rename it.

**Why:** one way of doing each thing keeps the repo readable. A free-written module drifts from it on day one.

### 11. No swallowed errors

No empty `catch`, and no catch that throws the error away or logs it and carries on. Handle it, or wrap it in the project's one error shape and pass it on. Never re-throw it as a generic error that loses its code. The full error system is rule 5 in [app-conventions.md](app-conventions.md).

**Why:** a swallowed error turns a loud bug into a silent wrong answer, found weeks later by a user.

### 12. Comments say why, not what

No comments that narrate the code (`// loop over the users`). Comment the reason a reader can't see: a workaround, a business rule, a trap. Each exported module API gets a one-line doc comment.

**Why:** narration goes stale. The one-line doc is what shows when someone hovers over the name.

### 13. Small pull requests

Stay under 1,000 changed lines, not counting lockfiles, generated files and test fixtures; check with `node .agents/skills/coordinate/scripts/pr-size.mjs --base origin/main`. Over that, split it, or give it the `size-exception` label and a `Size exception: <reason>` line in the description.

**Why:** reviewers, human or AI, catch less as a diff grows.

### 14. Naming and imports

- Files are kebab-case: `user-profile.tsx`, not `UserProfile.tsx`.
- Use the project's path alias (`@/lib/errors`), not a deep `../../../lib/errors`.
- One import order everywhere: outside packages, then the alias, then relative paths. Let the linter sort them.
- No barrel files. Import from the file itself, never from a folder's `index.ts`. Only a published library gets one. See rule 4 in [app-conventions.md](app-conventions.md).

**Why:** one style makes files easy to find and diffs easy to read. Case-only renames break on some systems. A barrel hides where code lives and drags the whole folder into the bundle.

### 15. Money, time and access go through their one module

- Money: `lib/money.ts`. No `number` arithmetic on decimals, no `parseFloat` on a price.
- Time: `lib/time.ts` and the injected `now`. No `Date.now()` or `new Date()` in a service, no `Date.parse` on user text.
- Logs go through `lib/logger.ts`, events through `track()`, env values through `lib/env.ts`, and access decisions through `check()`.

Rules 10 to 18 in [app-conventions.md](app-conventions.md) cover each.

**Why:** each module handles one trap once (floats losing cents, time zones, leaked tokens, typo'd event names, a missing role check). Going around it brings the trap back.

## Your own preferences

Add your rules here in the same shape: the rule, then one line of why. Then have an agent carry them into `build`, `pr-review` and, where a tool can check one, lint.

Prompts to start with:

1. *"Grill me on my code style. Three questions at a time, each with your recommended answer. Then add what I decide to the 'Your own preferences' section of `guide/code-style.md`."*
2. *"Read the last 20 merged pull requests and list the review comments I keep making. Turn each repeat into a rule with a short why, and add them here."*
3. *"Look at `src/modules/<the module I like best>` and write down the patterns it follows that aren't in this guide yet. Show me the list before you add anything."*

<!-- Add your rules below this line. -->
