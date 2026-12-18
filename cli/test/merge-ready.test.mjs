// #2348: merge-ready.mjs merges an approved, green pull request with no agent involved, pinned to its head, and
// merges nothing on untrusted, quoted, edited, self-approved or other-commit evidence. A fake gh answers every REST
// read, so no test calls GitHub, and no legacy record (insights, after-gate, hold) exists in the fixture.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { spawnSync } from "./child.mjs";
import { fakeGh, tmp, unixOnly } from "./helpers.mjs";

const SCRIPT = join(import.meta.dirname, "..", "..", ".agents", "skills", "coordinate", "scripts", "merge-ready.mjs");
const HEAD = "a".repeat(40);
const OTHER = "b".repeat(40);
const MERGED = "c".repeat(40);
const NOW = "2026-12-18T06:00:00Z";
const AT = "2026-12-18T05:00:00Z";
const COMMENTS = "repos/acme/app/issues/40/comments?per_page=100";
const MERGE = "repos/acme/app/pulls/40/merge";
const CLOSED = "repos/acme/app/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=50";

let next = 9000;
/** A comment as REST gives it: `login` wrote `body`, unedited unless `edited` differs from the creation time. */
const comment = (body, { login = "acme", edited = AT } = {}) =>
  ({ id: next++, user: { login, type: "User" }, created_at: AT, updated_at: edited, body });
const approve = (sha = HEAD, run = "review-run-7") => `Code review: approve @ ${sha}\nNeeds the person: no.\nReviewer run: ${run} · unknown`;
const changes = (sha = HEAD) => `Code review: request changes @ ${sha}\nNeeds the person: no.\nReviewer run: review-run-7 · unknown`;
const checks = (sha = HEAD) => `Checks: pass @ ${sha}\nFence: bubblewrap`;
const pull = (sha = HEAD, over = {}) => ({ number: 40, draft: false, base: { ref: "main" }, head: { sha }, body: "Closes #39", ...over });

/** The REST answers for one sweep: open pull requests `open`, #40's comments, commits and the claim on #39. */
const api = (comments, { open = [pull()], merge = { merged: true, sha: MERGED }, lastMerge = "2026-12-18T05:30:00Z", builder = "build-run-1" } = {}) => ({
  "repos/acme/app": { owner: { login: "acme" }, default_branch: "main" },
  "repos/acme/app/pulls?state=open&per_page=100": open,
  [COMMENTS]: comments,
  "repos/acme/app/pulls/40/commits?per_page=100": [{ sha: HEAD, commit: { message: `#39 Build it\n\nBuilder-run: ${builder}` } }],
  "repos/acme/app/issues/39/comments?per_page=100": [comment("Claimed by worker at 2026-12-18 04:00 UTC · branch feat/39-x\nBuilder run: build-run-0")],
  [MERGE]: merge,
  [CLOSED]: lastMerge ? [{ number: 38, merged_at: lastMerge }] : [],
});

/** Runs merge-ready.mjs `times` times against one fake GitHub. Returns the last result and every merge call. */
function sweep(answers, { times = 1, env = {} } = {}) {
  const dir = tmp("onrails-merge-ready-");
  const gh = fakeGh(tmp("onrails-merge-ready-gh-"), answers, { HOME: dir, ONRAILS_TRUSTED_ACCOUNTS: "", ONRAILS_NOW: NOW, ...env }, { cwd: dir });
  let r;
  for (let i = 0; i < times; i += 1) r = spawnSync(process.execPath, [SCRIPT, "--repo", "acme/app"], { cwd: dir, encoding: "utf8", env: gh.env });
  const calls = gh.calls().split("\n").filter(Boolean);
  return { ...r, out: r.stdout + r.stderr, merges: calls.filter((c) => c.endsWith(MERGE)) };
}

/** Asserts the sweep ran to its summary and made no merge call. */
function noMerge(r) {
  assert.equal(r.merges.length, 0, r.out);
  assert.match(r.out, /merge-ready: 0 merged, /);
}

test("AC-2348-1: WHEN a PR has a trusted approval from an independent run and Checks: pass at its head THEN one sweep merges it pinned to the head with a merge commit", unixOnly, () => {
  const r = sweep(api([comment(checks()), comment(approve())]));
  assert.equal(r.status, 0, r.out);
  assert.equal(r.merges.length, 1, r.out);
  assert.match(r.merges[0], new RegExp(`--method PUT -f merge_method=merge -f sha=${HEAD} ${MERGE}$`));
  assert.match(r.out, new RegExp(`merged #40 @ ${HEAD} as ${MERGED}`));
  assert.match(r.out, /1 merged, 0 approved but unmerged/);
});

test("AC-2348-2: WHEN the same qualifying PR is swept again after it merged THEN it merges exactly once", unixOnly, () => {
  const r = sweep(api([comment(checks()), comment(approve())], { open: { sequence: [[pull()], []] } }), { times: 3 });
  assert.equal(r.status, 0, r.out);
  assert.equal(r.merges.length, 1, r.out);
});

test("AC-2348-3: WHEN the evidence is untrusted, quoted, edited, for another commit or missing a part THEN nothing merges", unixOnly, async (t) => {
  const cases = [
    ["an outside approval", [comment(checks()), comment(approve(), { login: "stranger" })]],
    ["outside checks", [comment(checks(), { login: "stranger" }), comment(approve())]],
    ["a quoted approval", [comment(checks()), comment(`> ${approve()}`)]],
    ["an edited approval", [comment(checks()), comment(approve(), { edited: NOW })]],
    ["an edited checks pass", [comment(checks(), { edited: NOW }), comment(approve())]],
    ["an approval for another commit", [comment(checks()), comment(approve(OTHER))]],
    ["checks for another commit", [comment(checks(OTHER)), comment(approve())]],
    ["no checks", [comment(approve())]],
    ["a checks fail after the pass", [comment(checks()), comment(approve()), comment(`Checks: fail @ ${HEAD}`)]],
    ["an approval with no reviewer run", [comment(checks()), comment(`Code review: approve @ ${HEAD}\nNeeds the person: no.`)]],
  ];
  for (const [name, comments] of cases) {
    await t.test(name, () => {
      noMerge(sweep(api(comments)));
    });
  }
});

test("AC-2348-4: WHEN the reviewer run is a builder run of the PR THEN it is self-approval and nothing merges", unixOnly, async (t) => {
  await t.test("named in a commit trailer", () => {
    const r = sweep(api([comment(checks()), comment(approve(HEAD, "build-run-1"))]));
    noMerge(r);
    assert.match(r.out, /hold #40 .*self-approval/);
  });
  await t.test("named in the claim on the closed issue", () => {
    noMerge(sweep(api([comment(checks()), comment(approve(HEAD, "build-run-0"))])));
  });
  await t.test("no builder run named anywhere", () => {
    const answers = api([comment(checks()), comment(approve())]);
    answers["repos/acme/app/pulls/40/commits?per_page=100"] = [{ sha: HEAD, commit: { message: "#39 Build it" } }];
    answers["repos/acme/app/issues/39/comments?per_page=100"] = [];
    const r = sweep(answers);
    noMerge(r);
    assert.match(r.out, /no builder run is named/);
  });
});

test("AC-2348-5: WHEN a request for changes names the head THEN it blocks even after an approval, and queues a fix round up to the cap, then escalates", unixOnly, () => {
  const first = sweep(api([comment(checks()), comment(changes()), comment(approve())]));
  noMerge(first);
  assert.match(first.out, /fix #40 round 2 of 2/);
  const capped = sweep(api([comment(changes(OTHER)), comment(checks()), comment(changes()), comment(approve())]));
  noMerge(capped);
  assert.match(capped.out, /escalate #40: 2 rejected rounds reached the cap of 2/);
});

test("AC-2348-6: WHEN the head moves between the read and the merge THEN GitHub's refusal is reported, and the new head needs fresh evidence", unixOnly, () => {
  const moved = { ghError: "gh: Head branch was modified. Review and try the merge again. (HTTP 409)" };
  const r = sweep(api([comment(checks()), comment(approve())], { merge: moved, lastMerge: "2026-12-18T03:00:00Z" }));
  assert.equal(r.merges.length, 1, r.out);
  assert.match(r.out, /not merged #40 .*Head branch was modified/);
  const fresh = sweep(api([comment(checks()), comment(approve())], { open: [pull(OTHER)] }));
  noMerge(fresh);
});

test("AC-2348-7: WHEN an approved PR stays unmerged and the last merge is over an hour old THEN the sweep raises the red alarm", unixOnly, () => {
  const r = sweep(api([comment(approve())], { lastMerge: "2026-12-18T04:00:00Z" }));
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /0 merged, 1 approved but unmerged \(#40\), last merge 2\.0 h ago/);
  assert.match(r.out, /🔴 alarm/);
  const recent = sweep(api([comment(approve())]));
  assert.equal(recent.status, 0, recent.out);
  assert.match(recent.out, /last merge 0\.5 h ago/);
});

test("AC-2348-8: WHEN a PR is a draft or targets another branch THEN it is never merged", unixOnly, () => {
  noMerge(sweep(api([comment(checks()), comment(approve())], { open: [pull(HEAD, { draft: true }), pull(HEAD, { base: { ref: "dev" } })] })));
});
