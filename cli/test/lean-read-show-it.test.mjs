import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3035 slice 1: show-it.md splits the preview handoff (read first) from the screenshot transfer steps (read only
// when the person can't open a link). A shorter first read must not lose a step, a command or a destination.
const SOURCE = ".agents/skills/build/references/show-it.md";
const COPY = ".claude/skills/build/references/show-it.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file at f5881ead8b01, before the split.
const BEFORE_BYTES = 5036;
const ROUTE = "\n## Screenshot route\n";

const text = read(SOURCE);
const cut = text.indexOf(ROUTE);
const first = text.slice(0, cut);
const route = text.slice(cut);

test("AC-showit-1: WHEN a usable preview exists THEN the first read has the preview, try line and feedback request and stops before the screenshot route", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(cut > 0, "show-it.md has a Screenshot route section");
  assert.equal(text.indexOf(ROUTE, cut + 1), -1, "only one Screenshot route section");
  // The reader is told where to stop, and when to go on.
  assert.match(first, /^\*\*Where to stop\.\*\* The person opens a link on their own machine \(built alone, no cloud session, fixed port free\)\? Read to "Done when", then stop\. In a cloud session, in the loop, briefed by the live thread, or the port is taken: read "Screenshot route" at the end too\.$/m);
  // Preview handoff: server through the registry, fakes, link, page, try line, preview link, feedback question.
  assert.match(first, /^\*\*Built alone\*\* \(the person started you, no coordinator and no live thread above you\): you show it, steps 1 to 4, on the fixed port\./m);
  assert.match(first, /procs\.mjs start --why "show the person #<n>" --until "the person leaves" -- pnpm dev/);
  assert.match(first, /Stop it \(`procs\.mjs stop <id>`\) at the end of the session and at `\/afk`/);
  assert.match(first, /Keys missing\? Run on the fakes:\*\* the memory repositories and test keys\. Name each part that is faked or off/);
  assert.match(first, /\*\*On their machine:\*\* the link, the page to open and the try line\. "The app runs at http:\/\/localhost:3000\. Open \/list: the seeded items show\."/);
  assert.match(first, /\*\*A preview or the test site exists\?\*\* Link it too\./);
  assert.match(first, /\*\*Ask what to change:\*\* "Anything you'd change\?" An answer is feedback \(`back`, step 8\)/);
  assert.match(first, /^\*\*Done when\*\* built alone: the person has the link \(or the screenshots and the command\), the page, the try line, the faked parts and the question\./m);
  // The other paths still start from the first read and point at the route.
  assert.match(first, /\*\*In the loop, briefed by the live thread, or when the port is taken:\*\* use "Screenshot route" step 1 instead\./);
  assert.match(first, /\*\*In a cloud session\*\* \(Claude Code sets `CLAUDE_CODE_REMOTE=true`\) \*\*or in the loop, or briefed by the live thread,\*\* give both: the screenshots and the command for their machine, "Screenshot route" steps 2 to 5\./);
  // The screenshot transfer is not in the first read.
  assert.doesNotMatch(first, /playwright screenshot|git worktree|ls-remote|--strictPort|gh repo view/);
  assert.ok(Buffer.byteLength(first, "utf8") < BEFORE_BYTES, `the first read is under ${BEFORE_BYTES} B`);
});

test("AC-showit-1: WHEN the person can't open a link THEN the screenshot route keeps every step, including a rerun with unchanged images", () => {
  const steps = [
    // Free port in the loop, live thread or a taken port.
    /^1\. \*\*In the loop, briefed by the live thread, or when the port is taken:\*\* start `pnpm dev --port <free> --strictPort` through the registry as in step 1, with `--until "the screenshots are taken"`/m,
    /Screenshot the address the server printed, never 3000, then stop it\./,
    // Four screenshots, outside the checkout.
    /`S=\$\{TMPDIR:-\/tmp\}\/shots-<n>`, outside the checkout so `git add -A` never picks them up/,
    /`pnpm exec playwright install chromium`/,
    /`pnpm dlx playwright@<version> \.\.\.` with an exact version you checked on the registry/,
    /`pnpm exec playwright screenshot --viewport-size=1280,800 --color-scheme=<scheme> <url> \$S\/desktop-<scheme>\.png`, and the same at `390,844` to `\$S\/phone-<scheme>\.png`/,
    // The branch command.
    /`git fetch && git switch <branch>`, then `pnpm install && pnpm dev`, and the link\./,
    // Public repo gate.
    /\*\*Public repo\*\* \(`gh repo view --json visibility`\) \*\*and the app not launched\?\*\*/,
    /On Full, don't ask: keep them private and record "AI pick, not reviewed"\. Until a yes is in `docs\/decisions\.md`, push nothing/,
    // Transfer: own branch, rerun, unchanged images, cleanup, comment.
    /on their own branch `B`: `screenshots\/pr-<n>`, or `screenshots\/<your branch>` with no pull request \(Hands-on\)\. Never the pull request's branch or main\./,
    /A rerun \(`git ls-remote --exit-code origin refs\/heads\/B` exits 0\)\? `git fetch origin B:B`, `git worktree add \$W B`, and commit on top\./,
    /Otherwise `git worktree add --orphan -b B \$W` \(git before 2\.42: `git worktree add --detach \$W && git -C \$W switch --orphan B`\)\./,
    /`git -C \$W diff --cached --quiet` passes \(same screenshots as last time\)\? Skip the commit and the push\. Otherwise commit and `git -C \$W push origin B`\. Either way, `git worktree remove \$W`\./,
    /`!\[desktop light\]\(https:\/\/github\.com\/<owner>\/<repo>\/blob\/B\/desktop-light\.png\?raw=true\)`/,
    /`https:\/\/github\.com\/<owner>\/<repo>\/tree\/B` in your report\./,
  ];
  for (const re of steps) assert.match(route, re);
  // The loop's done-when (read on every path) still names the screenshots branch and the stopped server.
  assert.match(first, /In the loop, or briefed by the live thread: the screenshots are on `screenshots\/pr-<n>`[^\n]*and your server is stopped\./);
});

test("AC-showit-1: WHEN the file is cut THEN every destination it named before survives", () => {
  // Every link, command, path and file the file named at f5881ead8b01.
  const destinations = [
    "rule 15 in `AGENTS.md`", "\"Commands that work here\"", "`stack-tanstack-start`", "http://localhost:3000",
    "`secrets`", "`back`, step 8", "`ask`", "`docs/decisions.md`", "build step 12", "`CLAUDE_CODE_REMOTE=true`",
    "`W=${TMPDIR:-/tmp}/shots-<n>-git`", "`cp $S/*.png $W/`", "`git -C $W add -A`",
    "node -e \"const s=require('net').createServer().listen(0,()=>{console.log(s.address().port);s.close()})\"",
  ];
  for (const d of destinations) assert.ok(text.includes(d), `show-it.md still names ${d}`);
});
