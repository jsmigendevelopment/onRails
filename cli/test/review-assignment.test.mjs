// #2401: a review assignment stays open until a verified verdict for the matching head exists. reviewAssignment() is
// tested on its own with REST-shaped comments, and review-assignment.mjs runs from a temp checkout against a fake gh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "./child.mjs";
import { copyGitHubTrust, fakeGh, tmp, unixOnly } from "./helpers.mjs";
import { REPO, SCRIPTS, SHA, git } from "./insights-land-fakes.mjs";

const { reviewAssignment } = await import(join(REPO, SCRIPTS, "review-assignment.mjs"));
const OLD = "a".repeat(40);
const AT = "2026-12-18T06:48:55Z";
const comment = (id, body, { login = "acme", edited = AT } = {}) => ({ id, user: { login, type: "User" }, created_at: AT, updated_at: edited, body });
const approve = (sha = SHA, opts) => comment(12, `Code review: approve @ ${sha}\n\nLooks right.`, opts);
const trusted = (c) => c.user.login === "acme";
const state = (comments, { assigned = SHA, head = SHA, run } = {}) => reviewAssignment({ assigned, head, run, comments, trusted });

test("AC-2401-1: WHEN the reviewer run fails without a verdict THEN the assignment stays open and says to assign it again", () => {
  const got = state([comment(10, "Checks: pass @ " + SHA)], { run: "failed" });
  assert.equal(got.open, true);
  assert.match(got.why.join("\n"), /run failed: assign the review again/);
});

test("AC-2401-2: WHEN the run ends but no durable verdict exists THEN the assignment stays open", async (t) => {
  const cases = [
    ["no comment at all", []],
    ["a verdict in prose, not the first line", [comment(12, `Done.\nCode review: approve @ ${SHA}`)]],
    ["a verdict by an untrusted account", [approve(SHA, { login: "mallory" })]],
    ["an edited verdict", [approve(SHA, { edited: "2026-12-18T07:00:00Z" })]],
    ["a short sha", [comment(12, `Code review: approve @ ${SHA.slice(0, 7)}`)]],
  ];
  for (const [name, comments] of cases) {
    await t.test(name, () => {
      const got = state(comments);
      assert.equal(got.open, true, name);
      assert.match(got.why.join("\n"), /ended without a verdict/);
    });
  }
  assert.match(state([], { run: "running" }).why.join("\n"), /still going/);
});

test("AC-2401-3: WHEN the head moves THEN an old verdict closes nothing and the new head needs a review", () => {
  const moved = state([approve(OLD)], { assigned: OLD, head: SHA });
  assert.equal(moved.open, true);
  assert.match(moved.why.join("\n"), /head moved from a{40} to c{40}/);
  assert.equal(state([approve(OLD)]).open, true, "a verdict for the old head doesn't close the new head's review");
  assert.equal(state([approve()], { head: "" }).open, true, "an unreadable head closes nothing");
});

test("AC-2401-4: WHEN a trusted, unedited verdict names the matching head THEN the assignment closes", () => {
  assert.deepEqual(state([approve()], { run: "failed" }), { open: false, verdict: "approve", why: [] });
  const changes = state([comment(13, `Code review: request changes @ ${SHA}\n\n- must fix: x`)]);
  assert.deepEqual(changes, { open: false, verdict: "request changes", why: [] });
});

test("AC-2401-5: WHEN review-assignment.mjs runs over REST THEN it exits 0 only on a verdict for the current head", unixOnly, () => {
  const root = tmp("onrails-review-assignment-");
  git(root, "init", "-q", "-b", "main");
  cpSync(join(REPO, SCRIPTS), join(root, SCRIPTS), { recursive: true });
  copyGitHubTrust(root);
  const run = (head, comments, extra = []) => {
    const repo = "jsmigendevelopment/onRails";
    const gh = fakeGh(tmp("onrails-review-assignment-gh-"), {
      [`repos/${repo}`]: { owner: { login: "acme" } },
      [`repos/${repo}/pulls/40`]: { number: 40, head: { sha: head } },
      [`repos/${repo}/issues/40/comments?per_page=100`]: comments,
    }, {}, { cwd: root });
    return spawnSync(process.execPath, [join(root, SCRIPTS, "review-assignment.mjs"), "40", "--repo", repo, "--sha", SHA, ...extra], { cwd: root, encoding: "utf8", env: gh.env });
  };
  const closed = run(SHA, [approve()]);
  assert.equal(closed.status, 0, closed.stdout + closed.stderr);
  assert.match(closed.stdout, /closed, verdict approve/);
  const failed = run(SHA, [], ["--run", "failed"]);
  assert.equal(failed.status, 1, failed.stdout + failed.stderr);
  assert.match(failed.stdout, /stays open/);
  const moved = run(OLD, [approve()]);
  assert.equal(moved.status, 1, moved.stdout + moved.stderr);
  assert.equal(run(SHA, [], ["--run", "lost"]).status, 2);
});
