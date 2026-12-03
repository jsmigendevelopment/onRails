// #1176: the board stays true without a local event for every change. `sync` reads the PR and issue lists (fixture files
// here, never a live call) and writes the events that move merged and closed work and resolve cleared needs-you items.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const BOARD = join(REPO, ".agents/skills/coordinate/scripts/board.mjs");
const NOW = "2026-12-02T12:00:00Z";
const pull = (number, extra) => ({ number, state: "open", merged_at: null, closed_at: null, html_url: `https://github.com/acme/app/pull/${number}`, head: { ref: `feat/${number - 1}-work` }, user: { login: "me" }, ...extra });
const issue = (number, extra) => ({ number, state: "open", html_url: `https://github.com/acme/app/issues/${number}`, ...extra });

function setup(prs, issues) {
  const checkout = tmp("onrails-co-"), home = tmp("onrails-home-"), cache = tmp("onrails-cache-");
  execFileSync("git", ["-C", checkout, "init", "-q", "-b", "main"], { env: safeEnv() });
  writeFileSync(join(cache, "prs.json"), JSON.stringify(prs));
  writeFileSync(join(cache, "issues.json"), JSON.stringify(issues));
  return { checkout, home, cache };
}
const run = (s, args) => spawnSync(process.execPath, [BOARD, ...args, "--project", "app"], {
  cwd: s.checkout, encoding: "utf8",
  env: safeEnv({ HOME: s.home, USERPROFILE: s.home, CLAUDE_PROJECT_DIR: "", ONRAILS_NOW: NOW, TZ: "UTC" }),
});
const sync = (s) => run(s, ["sync", "--repo", "acme/app", "--prs-file", join(s.cache, "prs.json"), "--issues-file", join(s.cache, "issues.json")]);
const section = (text, heading) => text.split(/^## /m).find((p) => p.startsWith(heading)) ?? "";
// An event written at an earlier time, as the real loop's pr-opened is.
const opened = (s, issueNumber, prNumber) => run(s, ["event", "pr-opened", JSON.stringify({ ts: "2026-12-02T07:00:00Z", issue: issueNumber, pr: prNumber, title: `Work ${issueNumber}` })]);
const board = (s) => run(s, ["render", "--print"]).stdout;

test("AC-1176-1: WHEN a PR in review is merged on GitHub AND sync runs THEN it moves to merged", () => {
  const s = setup([pull(5, { state: "closed", merged_at: "2026-12-02T09:00:00Z" })], []);
  assert.equal(opened(s, 4, 5).status, 0);
  assert.match(section(board(s), "🔍 In review"), /PR #5/);
  const r = sync(s);
  assert.equal(r.status, 0, r.stderr);
  const after = board(s);
  assert.doesNotMatch(section(after, "🔍 In review"), /PR #5/);
  assert.match(section(after, "✅ Merged today"), /PR #5/);
  assert.equal(sync(s).stdout.trim(), JSON.stringify({ ok: true, written: [] }), "a second run writes nothing");
});

test("AC-1176-1: WHEN a PR merged today has no local event AND sync runs THEN it is on the merged list, and a closed PR leaves review", () => {
  const s = setup([pull(7, { state: "closed", merged_at: "2026-12-02T08:00:00Z" }), pull(9, { state: "closed", closed_at: "2026-12-02T08:30:00Z" })], []);
  assert.equal(opened(s, 8, 9).status, 0);
  assert.equal(sync(s).status, 0);
  const after = board(s);
  assert.match(section(after, "✅ Merged today"), /PR #7/);
  assert.doesNotMatch(section(after, "🔍 In review"), /PR #9/);
});

test("AC-1176-2: WHEN a needs-you event has no issue AND a resolved event names its id THEN it leaves Needs you now", () => {
  const s = setup([], []);
  const added = run(s, ["event", "needs-you", "level=blocker", "title=Build box sign-in", "note=check it"]);
  const { id } = JSON.parse(added.stdout);
  assert.match(id, /^[0-9a-f]{8}$/);
  assert.match(section(board(s), "🛑 Needs you now"), /Build box sign-in/);
  assert.equal(run(s, ["event", "resolved", `id=${id}`]).status, 0);
  assert.doesNotMatch(section(board(s), "🛑 Needs you now"), /Build box sign-in/);
});

test("AC-1176-2 / AC-1438-6: WHEN an ask with no ID links an issue that is closed AND sync runs THEN it stays open as legacy, ambiguous, with a discrepancy line, and nothing is resolved", () => {
  const s = setup([], [issue(12, { state: "closed" })]);
  assert.equal(run(s, ["event", "needs-you", "level=blocker", "title=Stuck", "link=https://github.com/acme/app/issues/12"]).status, 0);
  assert.match(section(board(s), "🛑 Needs you now"), /Stuck/);
  assert.equal(sync(s).status, 0);
  assert.match(section(board(s), "🛑 Needs you now"), /Stuck.*legacy, ambiguous/);
  assert.match(section(board(s), "🛑 Needs you now"), /Stuck.*discrepancy: issue #12 is closed on GitHub\. Still open/);
  const log = readFileSync(join(s.home, ".onrails", "boards", "app.events.jsonl"), "utf8");
  assert.equal(log.split("\n").filter(Boolean).map((l) => JSON.parse(l)).some((e) => e.type === "resolved"), false);
});
