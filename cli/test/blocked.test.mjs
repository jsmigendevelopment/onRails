// #2429: a capped PR gets one terminal label, status:blocked, and no sweep queues it again until its head changes.
// A fake gh answers every REST call, so no test calls GitHub.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { fakeGh, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { dispatch } from "../../.agents/skills/coordinate/scripts/dispatcher.mjs";

const SCRIPTS = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/", import.meta.url));
const HEAD = "a".repeat(40);
const OTHER = "b".repeat(40);
const NOW = "2026-12-18T06:00:00Z";
const AT = "2026-12-18T05:00:00Z";
const COMMENTS = "repos/acme/app/issues/40/comments?per_page=100";
const POST_COMMENT = "repos/acme/app/issues/40/comments";
const LABELS = "repos/acme/app/issues/40/labels";
const UNLABEL = "repos/acme/app/issues/40/labels/status%3Ablocked";

let next = 9000;
const comment = (body, login = "acme") => ({ id: next++, user: { login, type: "User" }, created_at: AT, updated_at: AT, body });
const blockedLine = (sha = HEAD) => comment(`Blocked @ ${sha}: two no-op fix rounds\n\n— blocked.mjs (#2429)`);
const changes = (sha = HEAD) => comment(`Code review: request changes @ ${sha}\nNeeds the person: no.\nReviewer run: review-run-7 · unknown`);
const pull = (sha = HEAD, labels = ["status:blocked"]) =>
  ({ number: 40, draft: false, base: { ref: "main" }, head: { sha }, body: "Closes #39", labels: labels.map((name) => ({ name })) });

/** Runs `script` `times` times against one fake GitHub. Returns every result, the calls and the write calls. */
function run(script, args, answers, { times = 1 } = {}) {
  const dir = tmp("onrails-blocked-");
  const gh = fakeGh(tmp("onrails-blocked-gh-"), {
    "repos/acme/app": { owner: { login: "acme" }, default_branch: "main" },
    [POST_COMMENT]: { id: 1 }, [LABELS]: [{ name: "status:blocked" }], [UNLABEL]: [], ...answers,
  }, { HOME: dir, ONRAILS_TRUSTED_ACCOUNTS: "", ONRAILS_NOW: NOW }, { cwd: dir });
  const results = [];
  for (let i = 0; i < times; i += 1) {
    const r = spawnSync(process.execPath, [join(SCRIPTS, script), ...args], { cwd: dir, encoding: "utf8", env: gh.env });
    results.push({ ...r, out: r.stdout + r.stderr });
  }
  const calls = gh.calls().split("\n").filter(Boolean);
  const writes = calls.filter((c) => /--method (POST|DELETE|PUT)/.test(c));
  return { ...results.at(-1), results, calls, writes };
}

const block = (answers, opts) =>
  run("blocked.mjs", ["--repo", "acme/app", "--pr", "40", "--head", HEAD, "--reason", "two no-op fix rounds"], answers, opts);
const sweep = (answers, opts) => run("merge-ready.mjs", ["--repo", "acme/app"], answers, opts);

test("AC-2429-1: WHEN the worker skips a PR as capped THEN the PR carries status:blocked and one reason comment after that run", unixOnly, () => {
  const r = block({ "repos/acme/app/pulls/40": pull(HEAD, []), [COMMENTS]: { sequence: [[], [blockedLine()]] } }, { times: 2 });
  for (const one of r.results) assert.equal(one.status, 0, one.out);
  const labels = r.writes.filter((c) => c.endsWith(LABELS));
  assert.ok(labels.length >= 1 && labels.every((c) => c.includes("labels[]=status:blocked")), r.calls.join("\n"));
  // The fake logs a comment's body over several lines: its first line carries the method and the body's start.
  const posts = r.calls.filter((c) => c.startsWith("api --method POST -f body="));
  assert.equal(posts.length, 1, "a second run at the same head posts no second comment");
  assert.match(posts[0], new RegExp(`body=Blocked @ ${HEAD}: two no-op fix rounds`));
  assert.match(r.results[1].out, /already recorded/);

  const moved = block({ "repos/acme/app/pulls/40": pull(OTHER, []), [COMMENTS]: [] });
  assert.equal(moved.status, 1, moved.out);
  assert.equal(moved.writes.length, 0, "a head that moved since the worker read it blocks nothing");
});

test("AC-2429-2: WHEN a sweep runs on a blocked PR whose head is unchanged THEN it adds no fix or review label", unixOnly, () => {
  const open = { "repos/acme/app/pulls?state=open&per_page=100": [pull()], [COMMENTS]: [changes(), blockedLine()] };
  const r = sweep(open, { times: 3 });
  for (const one of r.results) assert.match(one.out, new RegExp(`hold #40 @ ${HEAD}: status:blocked until its head changes`));
  assert.equal(r.writes.length, 0, r.calls.join("\n"));
  assert.doesNotMatch(r.out, /fix #40|escalate #40/);

  const plan = dispatch({ slots: 3, trusted: [], issues: [], pullRequests: [
    { number: 40, issue: 39, state: "changes-requested", blocked: true },
    { number: 41, issue: 38, state: "awaiting-review", blocked: true },
  ] });
  assert.deepEqual([plan.fixes, plan.reviews, plan.blocked], [[], [], [40, 41]]);
});

test("AC-2429-3: WHEN the head SHA changes THEN the blocked label is removed and the PR re-enters review once", unixOnly, () => {
  const answers = {
    "repos/acme/app/pulls?state=open&per_page=100": { sequence: [[pull(OTHER)], [pull(OTHER, [])]] },
    [COMMENTS]: [changes(), blockedLine()],
  };
  const r = sweep(answers, { times: 2 });
  const [first, second] = r.results;
  assert.match(first.out, new RegExp(`release #40 @ ${OTHER}: the head moved from ${HEAD}, so it goes back to review`));
  assert.doesNotMatch(second.out, /release #40/);
  assert.deepEqual(r.writes.map((c) => c.split(" ").at(-1)), [UNLABEL], "only the label removal; no queue at the new head");
  assert.deepEqual(dispatch({ slots: 2, trusted: [], issues: [], pullRequests: [{ number: 40, issue: 39, state: "awaiting-review" }] }).reviews, [40]);

  const outside = comment(`Blocked @ ${HEAD}: an outside comment`, "stranger");
  const byHand = sweep({ "repos/acme/app/pulls?state=open&per_page=100": [pull(OTHER)], [COMMENTS]: [outside] });
  assert.equal(byHand.writes.length, 0, "a label with no trusted Blocked line is a person's: the sweep leaves it");
  assert.match(byHand.out, /hold #40 .*with no trusted Blocked record, left for a person/);
});

test("AC-2429-4: WHEN the same PR + action repeats 3 times in 2 h THEN the waste check exits non-zero naming the PR", () => {
  const dir = tmp("onrails-health-");
  const H = (h) => new Date(Date.parse(NOW) - h * 3600_000).toISOString();
  const row = { repo: "acme/app", pr: 40, action: "fix", head: HEAD };
  const write = (rows) => writeFileSync(join(dir, "actions.jsonl"), rows.map((a) => JSON.stringify(a) + "\n").join(""));
  const health = (cmd) => spawnSync(process.execPath, [join(SCRIPTS, "health.mjs"), cmd], {
    encoding: "utf8", env: { ...safeEnv({}), ONRAILS_HEALTH_DIR: dir, ONRAILS_NOW: NOW } });
  write([{ at: H(3), ...row }, { at: H(1.5), ...row }, { at: H(0.5), ...row }]);
  const two = health("waste");
  assert.equal(two.status, 0, "two in the window is not yet waste");
  write([{ at: H(1.9), ...row }, { at: H(1), ...row }, { at: H(0.1), ...row }]);
  const three = health("waste");
  assert.equal(three.status, 1);
  assert.equal(three.stdout.trim(), "waste: acme/app#40 fix ×3 in 2h");
  const check = health("check");
  assert.equal(check.status, 1, "the check-in fails too");
  assert.match(check.stdout, /^waste: acme\/app#40 fix ×3 in 2h$/m);
});
