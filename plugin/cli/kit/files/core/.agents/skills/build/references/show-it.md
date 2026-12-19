# Show it

Build step 11 sends you here for a visible change: a page, screen or view the person sees. A change only the command line or a script sees skips this file.

The person steers by looking. Show each visible step as soon as it renders, on top of the test site, not instead of it.

**Built alone** (the person started you, no coordinator and no live thread above you): you show it, steps 1 to 4, on the fixed port. **Built in the loop, or briefed by the live thread:** your look is screenshots plus the branch command, never a link. The fixed port belongs to the coordinator or the live thread; the coordinator keeps the person's server and asks the question.

**Where to stop.** The person opens a link on their own machine (built alone, no cloud session, fixed port free)? Read to "Done when", then stop. In a cloud session, in the loop, briefed by the live thread, or the port is taken: read "Screenshot route" at the end too.

1. **Start the dev server in the background, through the process registry** (rule 15 in `AGENTS.md`), with the dev command and port from "Commands that work here" in `AGENTS.md` or the stack pack's (`stack-tanstack-start`: `pnpm dev`, http://localhost:3000): `node .agents/skills/ask/scripts/procs.mjs start --why "show the person #<n>" --until "the person leaves" -- pnpm dev`. The log it names holds the link. Say it's running and keep it running while the person is here. Stop it (`procs.mjs stop <id>`) at the end of the session and at `/afk`.
   - **In the loop, briefed by the live thread, or when the port is taken:** use "Screenshot route" step 1 instead.
2. **Keys missing? Run on the fakes:** the memory repositories and test keys. Name each part that is faked or off: "Sign-in is off until the Clerk keys are set." The first look never waits on `secrets`.
3. **Give the person a way to look.**
   - **On their machine:** the link, the page to open and the try line. "The app runs at http://localhost:3000. Open /list: the seeded items show."
   - **In a cloud session** (Claude Code sets `CLAUDE_CODE_REMOTE=true`) **or in the loop, or briefed by the live thread,** give both: the screenshots and the command for their machine, "Screenshot route" steps 2 to 5. Give the try line too.
   - **A preview or the test site exists?** Link it too.
4. **Ask what to change:** "Anything you'd change?" An answer is feedback (`back`, step 8), so they can steer now.

**Done when** built alone: the person has the link (or the screenshots and the command), the page, the try line, the faked parts and the question. In the loop, or briefed by the live thread: the screenshots are on `screenshots/pr-<n>` (or only in your report, on a public repo without a yes) with one pull request comment linking them, nothing new is untracked in your checkout, your report has the links, the branch command, the try line and the faked parts, and your server is stopped.

## Screenshot route

1. **In the loop, briefed by the live thread, or when the port is taken:** start `pnpm dev --port <free> --strictPort` through the registry as in step 1, with `--until "the screenshots are taken"`, on a free port (`node -e "const s=require('net').createServer().listen(0,()=>{console.log(s.address().port);s.close()})"`). Screenshot the address the server printed, never 3000, then stop it.
2. **Four screenshots** with Playwright's Chromium in `S=${TMPDIR:-/tmp}/shots-<n>`, outside the checkout so `git add -A` never picks them up. Chromium missing: `pnpm exec playwright install chromium`. No Playwright in the project: `pnpm dlx playwright@<version> ...` with an exact version you checked on the registry (the stack pack's pin, if it has one), `install chromium` first; or skip the screenshots and give only the command. For each `<scheme>` of `light` and `dark`: `pnpm exec playwright screenshot --viewport-size=1280,800 --color-scheme=<scheme> <url> $S/desktop-<scheme>.png`, and the same at `390,844` to `$S/phone-<scheme>.png`.
3. **The command for their machine:** `git fetch && git switch <branch>`, then `pnpm install && pnpm dev`, and the link.
4. **Public repo** (`gh repo view --json visibility`) **and the app not launched?** Pushed screenshots show it to anyone. Ask once whether they may be public (a ⏳ decision through `ask`; in the loop, in your report). On Full, don't ask: keep them private and record "AI pick, not reviewed". Until a yes is in `docs/decisions.md`, push nothing: give the screenshots in your report only, as local paths or images shown in the session.
5. **Get the screenshots to the person** once the pull request exists (build step 12), on their own branch `B`: `screenshots/pr-<n>`, or `screenshots/<your branch>` with no pull request (Hands-on). Never the pull request's branch or main. `W=${TMPDIR:-/tmp}/shots-<n>-git`:
   1. A rerun (`git ls-remote --exit-code origin refs/heads/B` exits 0)? `git fetch origin B:B`, `git worktree add $W B`, and commit on top. Otherwise `git worktree add --orphan -b B $W` (git before 2.42: `git worktree add --detach $W && git -C $W switch --orphan B`).
   2. `cp $S/*.png $W/` and `git -C $W add -A`. `git -C $W diff --cached --quiet` passes (same screenshots as last time)? Skip the commit and the push. Otherwise commit and `git -C $W push origin B`. Either way, `git worktree remove $W`.
   3. Post one pull request comment with each image: `![desktop light](https://github.com/<owner>/<repo>/blob/B/desktop-light.png?raw=true)`, and the same links in your report. No pull request? Put the links and `https://github.com/<owner>/<repo>/tree/B` in your report.
