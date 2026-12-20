import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

// #3062 slice 3: references/local-mode.md answers "the GitHub budget is low or spent" first and stops there. The local
// cases (no remote, another host) read on. A shorter first read must not lose the low/spent split, the return
// conditions or a destination, and the spent-budget route must still reach its cases without the no-remote setup.
const SOURCE = ".agents/skills/coordinate/references/local-mode.md";
const COPY = ".claude/skills/coordinate/references/local-mode.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// The whole file on 42d8d9313 (and on aimain eada98c9), which a low-budget reader had to read in full.
const BEFORE_BYTES = 13539;
const STOP = /^\*\*Under 20% left\?\*\* Stop here: the loop stays out of local mode\. \*\*Rate-limited\?\*\* Read "Pick the case" and "Every case", then skip to "Push, no API"\. "No remote" is for a repo with no remote yet\.$/m;

const text = read(SOURCE);
const stop = text.match(STOP);
const cut = stop ? stop.index + stop[0].length : -1;
const first = text.slice(0, cut);
const section = (doc, name) => {
  const i = doc.indexOf(`\n## ${name}\n`);
  assert.ok(i >= 0, `no "## ${name}"`);
  const j = doc.indexOf("\n## ", i + 1);
  return doc.slice(i, j < 0 ? doc.length : j);
};
// Initial repository setup lives in "No remote" and "Every case": the naming step's first push, issue files, worktrees.
const SETUP = /naming\.md|first push of main|git worktree add|docs\/issues\/NNN-short-title\.md/;

test("AC-1913113-1: WHEN an existing remote is reachable with low quota THEN the first read splits low from exhausted and stops before any setup", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.ok(cut > 0, "local-mode.md has the stop line");
  // The router sends a budget reader to the budget section before any case.
  assert.match(first, /^Sent here by a low or spent GitHub budget\? Read "Low or exhausted API" first\. No remote, or a host that isn't GitHub\? Go to "Pick the case"\.$/m);
  const low = section(first, "Low or exhausted API");
  // Low: not local mode, the slower sweep, no new builders, and the return condition.
  assert.match(low, /\*\*Under 20% left\*\* on `resources\.core` or `resources\.graphql`: not local mode yet\. Sweep every 30 minutes and start no new builders: `T interval 30`\. Back above 20%: `T interval 10`\./);
  assert.match(low, /A one-shot's next arm uses the new interval\. A repeating timer: only on `changed`, stop it and arm one at the new interval \(`coordinate`, Start, step 1\)\./);
  // Exhausted: the trigger, how long, the report, and where it returns.
  assert.match(low, /\*\*Rate-limited\*\* \(the table's trigger, in "Pick the case"\): switch to that case until the later of the two `reset` times, or, for a secondary limit, `retry-after` seconds after the failed call/);
  assert.match(low, /a secondary limit is a 403 or 429 with a `retry-after` header/);
  assert.match(low, /report it as \[blocked tools and rate limits\]\(\.\.\/\.\.\/ask\/references\/agent-rules\.md#blocked-tools-and-rate-limits\) says: an ℹ️ FYI with that reset time\./);
  assert.match(low, /You leave local mode at "Push, no API" step 7, "After the limit"\./);
  assert.match(low, /\*\*Hand off through the local cache:\*\* every sweep saves its lists \(`<project>-issues\.json` and `<project>-prs\.json`\) in the cache `board\.md`, "Render", names\. Rate-limited, step 7 picks and claims only from there\./);
  // The low reader stops before the case table and every setup step.
  assert.doesNotMatch(first, SETUP);
  assert.doesNotMatch(first, /^\| Case \| When \|/m);
  assert.ok(existsSync(new URL("../../.agents/skills/ask/references/agent-rules.md", import.meta.url)), "the report link resolves");
  assert.match(read(".agents/skills/ask/references/agent-rules.md"), /^## Blocked tools and rate limits$/m);
  assert.ok(bytes(first) < BEFORE_BYTES, `the first read is ${bytes(first)} B, under ${BEFORE_BYTES} B`);
});

test("AC-1913113-1: WHEN the budget is exhausted THEN the route reaches the rate-limited case and its return without the no-remote setup", () => {
  const route = ["Pick the case", "Every case", "Push, no API"].map((n) => section(text, n));
  const [pick, , push] = route;
  assert.match(pick, /\| \*\*Push, no API: rate-limited\*\* \| GitHub's `resources\.core` or `resources\.graphql` `remaining` is 0, or a `gh` call failed with a rate-limit 403 or 429 \| on GitHub, from the sweep cache \| queued, replayed after the limit \|/);
  assert.match(push, /6\. \*\*Queue every API-only action\*\*/);
  assert.match(push, /\*\*Pick\*\* from the sweep cache, `<project>-issues\.json` and `<project>-prs\.json`\./);
  assert.match(push, /\*\*After the limit,\*\* replay the queue in order\./);
  assert.match(push, /Delete each line once it's done, then the `claims` branch\. Then leave local mode\./);
  // The setup the spent-budget route skips is still whole in "No remote".
  const none = section(text, "No remote");
  assert.ok(route.every((s) => !s.includes(none)), "the route does not include the no-remote section");
  assert.match(none, /8\. \*\*A remote appears\?\*\* Leave this case\. The first push of main to the new, empty repo is the naming step's setup/);
  const routeBytes = bytes(text.slice(0, cut)) + route.reduce((t, s) => t + bytes(s), 0);
  assert.ok(routeBytes < BEFORE_BYTES, `the spent-budget route reads ${routeBytes} B, under ${BEFORE_BYTES} B`);
});

test("AC-1913113-1: WHEN the file is reordered THEN every case and destination it named before survives", () => {
  for (const name of ["Low or exhausted API", "Pick the case", "Every case", "No remote", "Push, no API"]) section(text, name);
  // The budget section comes before the case table, and the table before the cases.
  assert.ok(text.indexOf("\n## Low or exhausted API\n") < text.indexOf("\n## Pick the case\n"));
  assert.ok(text.indexOf("\n## Pick the case\n") < text.indexOf("\n## Every case\n"));
  const destinations = [
    "`coordinate`, \"Go easy on the GitHub API\"", "`gh api rate_limit`", "`T interval 30`", "`T interval 10`",
    "`board.md`, \"Render\"", "../../ask/references/agent-rules.md#blocked-tools-and-rate-limits", "`docs/issues/`",
    "pr-size.mjs --base main --head <sha>", "`insights.mjs write`", "insights.mjs has-records --issue <n> --sha <sha>", "`agent-files.mjs gate`", "`own-branch.mjs`",
    "`qa`", "`test:e2e`", "`docs/state.md`", "`<project>-queue.md`", "`claims`", "`loop-status`", "`--match-head-commit <sha>`",
    "`glab auth status`", "`issues`, \"No GitHub yet?\"", "`idea`'s `references/naming.md`, step 5", "**Done when**",
  ];
  for (const d of destinations) assert.ok(text.includes(d), `local-mode.md still names ${d}`);
  assert.match(text, /^# Local mode: the loop without the GitHub API$/m);
});
