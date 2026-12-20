# Contributing

Thanks for helping. This kit is small on purpose, so the bar for adding things is high. Fixes and clearer words are always welcome.

## Before you start

- **A bug or a small fix:** open an issue with the bug template, or send a pull request.
- **A new skill, pack or add-on:** open an issue with the idea template first. Wait for a yes before you build it.

## Propose a skill

A skill is one job, with steps an agent follows. Say in the issue:

- the job, and the words a person says when they need it;
- why an existing skill can't do it;
- which skill calls it, and which skill it names next;
- what it costs in tokens. Skills load only when named, but `AGENTS.md` loads every session, so keep that file lean.

## Propose a pack or add-on

A stack pack is a working starter app. An add-on is an optional piece for a pack. Say in the issue:

- the stack, and who needs it;
- that every library is popular, maintained and under a licence that's fine in a closed-source product (MIT, Apache-2.0, BSD or similar);
- that it has a free tier, or runs with no account at all;
- how it meets the check contract: `check`, `lint`, `typecheck`, `test`, `test:e2e` and `build`.

A ready pack must run, test and build on a clean install with no accounts and no keys. With no keys set, an add-on must still build, and its feature stays off. Pin exact versions.

## Edit a skill

Skills have two copies. `.agents/skills/` is the master. `.claude/skills/` is a mirror.

1. Edit the skill in `.agents/skills/<name>/`.
2. Run `node scripts/sync-skills.mjs` to copy it to `.claude/skills/`.
3. Commit both copies.

Never edit `.claude/skills/` by hand. CI fails if the copies differ.

### Parallel slices

Some issues build their slices at the same time, one pull request each. Each slice's bundle run rewrites the same `plugin/cli/` files, so the pull requests clash. The rules below apply only when the issue or your brief says an integration job owns the combined bundle. Without that line, follow the steps above.

1. Edit the master in `.agents/skills/`, run `node scripts/sync-skills.mjs`, and commit the master and its `.claude/skills/` copy.
2. Leave `plugin/cli/` and `plugin/cli/kit/manifest.json` to the integration job. It runs `cd cli && npm run bundle` once, on the combined result.
3. Touch only the files your slice declares. Two slices never declare the same file.
4. In the pull request, list the source files, their mirrors, the sync outputs the job will write for them (the paths under `plugin/cli/kit/files/core/`), the tests, and a before and after measurement: the bytes of each changed file (`wc -c`).

The last numbered slice gets no extra duty. It leaves the bundle to the integration job too.

## Run the checks

From the repo root:

```bash
node scripts/sync-skills.mjs --check
node scripts/check-research.mjs research/
node .agents/skills/coordinate/scripts/pr-size.mjs --base origin/main
cd cli && npm run bundle && npm test
```

`pr-size.mjs` fails at 1,000 changed lines or more, not counting lockfiles, generated files and test fixtures. Split the change, or give the pull request the `size-exception` label and a `Size exception: <reason>` line.

The CLI tests need Node 22.12 or later. Run `npm --prefix cli run bundle` with registry access before running the suite or the ask exception test directly. The bundle command installs the locked CLI test dependencies. To run one test file, from `cli/`: `node --require ./test/safe-path-preload.mjs --test test/<file>`. The `--require` gives it the same safe `PATH` as `npm test`, so it never runs your real `claude` or `codex`.

If you changed a script, run `node --check <file>` and its `--dry-run`. If you changed a pack, run its `pnpm check` and `pnpm test:e2e` on a clean install. Then run `npm test` in `cli/` with `ONRAILS_PRETTIER_INSTALL=1` (needs the network), or with `ONRAILS_PRETTIER_DIR` set to the folder of the pack's pinned Prettier package (the one with its `package.json`). Without one of them the AC-421-2 tests skip, and a pack file Prettier would change still passes. Install a pack's dependencies in a copy outside the repo, never in `stacks/` of this clone: its `preinstall` guard stops a plain `pnpm install` there, so lefthook can't write a git hook into this repo's `.git`. `--ignore-scripts` also works.

Never weaken a test to make it pass. If a test looks wrong, say why in the pull request.

## Write like the kit

Every file a person or an agent reads follows the same voice:

- **Blunt.** Say what to do. Skip "you might want to consider".
- **Short sentences.** One idea each.
- **Plain words,** at about an 8th-grade level. If you need a technical term, explain it in plain words first.
- **No hype.** No "powerful", "seamless", "blazing fast" or "revolutionary". Show a number or say nothing.
- **Facts get a source and a date.** A version or a price you checked says when.

Writing or editing a skill or `AGENTS.md`? Follow the [`writing-for-agents`](.agents/skills/writing-for-agents/SKILL.md) skill: descriptions that trigger, steps with a clear "done when", and when to make a skill or a reference file.

## What the kit doesn't do

- **TanStack Start is the default; Next.js is a supported alternative.** Keep TanStack Start and Cloudflare as the recommended picks, and list Next.js as an option where it fits. Don't add links that push one host.
- No paid service as a default where a free tier or open source does the job.
- No secrets, tokens or `.env` files in commits, issues or logs.

## Pull requests

- One change per pull request. Say what changed and how you checked it.
- Fill in the pull request template.
- Add a changelog fragment, `changelog.d/<issue>.<type>.md`, and leave `CHANGELOG.md` alone. `changelog.d/README.md` has the format. A docs-only change, or one labelled `no-changelog`, needs none.

By contributing, you agree your work is released under the [MIT licence](LICENSE). Everyone here follows the [code of conduct](CODE_OF_CONDUCT.md).

## The npm page

The npm page is `cli/README.md`, made from the root `README.md` plus `cli/CLI.md` (the CLI reference). Edit those two, never `cli/README.md`, then run:

```bash
node scripts/npm-readme.mjs
```

CI fails if you forget, and `npm publish` runs it for you.
