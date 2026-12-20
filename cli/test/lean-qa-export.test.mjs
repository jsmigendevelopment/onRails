// #3057 slice 3: scripts/lean/qa-export.mjs pairs saved REST QA comments with ready notices and counts QA proof with
// qa-days.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { qaExport } from "../../scripts/lean/qa-export.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/qa-export.mjs", import.meta.url));

// Synthetic accounts, repository, issue numbers and SHAs only.
const OWNER = "acme";
const TRUST = { owner: OWNER, accounts: [] };
const REPO = "acme/app";
const CUT = "2030-01-10T12:00:00Z";
const sha = (c) => c.repeat(40);
const NOTICE_AT = "2030-01-10T15:00:00Z";
const MINUTE_LATER = "2030-01-10T15:01:00Z";

// A saved `gh api repos/acme/app/issues/N/comments` entry. `verified` adds the unedited edit data edit-data.mjs saves.
function comment(issue, body, { at = MINUTE_LATER, login = OWNER, verified = true, repository = REPO } = {}) {
  return {
    user: { login, type: "User" }, body, created_at: at,
    issue_url: `https://api.github.com/repos/${repository}/issues/${issue}`,
    ...(verified ? { editor: null, lastEditedAt: null } : { updated_at: "2030-01-10T16:00:00Z" }),
  };
}
const notice = (issue, at, head = sha("a")) => ({ issue, sha: head, at });

// The example: #7's notice for head a goes out at 15:00, QA passes at that head one minute later, and a second notice
// for the same head goes out after the comment. Only the second has proof when it is sent.
const EXAMPLE = {
  cut: CUT,
  project: REPO,
  notices: [notice(7, NOTICE_AT), notice(7, "2030-01-10T15:02:00Z")],
  threads: [{ issue: 7, comments: [comment(7, `QA: pass @ ${sha("a")}\n\nSecret detail: the cart page works.`)] }],
};

// A checkout whose origin names OWNER, so the command line's checkoutTrust approves OWNER and no one else.
function checkout() {
  const dir = tmp("onrails-qa-export-");
  const env = safeEnv({ HOME: dir, ONRAILS_TRUSTED_ACCOUNTS: "", GIT_CONFIG_GLOBAL: join(dir, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1" });
  for (const args of [["init", "-q"], ["remote", "add", "origin", `https://github.com/${REPO}.git`]]) {
    const r = spawnSync("git", args, { cwd: dir, encoding: "utf8", env });
    assert.equal(r.status, 0, r.stderr);
  }
  return { dir, env };
}

function run(input, args = []) {
  const { dir, env } = checkout();
  const file = join(dir, "export.json");
  writeFileSync(file, typeof input === "string" ? input : JSON.stringify(input));
  return spawnSync(process.execPath, [SCRIPT, ...args, file], { cwd: dir, encoding: "utf8", env });
}

test("AC-1913073-1: a QA pass one minute after the notice credits only the second notice, sent after the comment", () => {
  const result = qaExport(EXAMPLE, TRUST);
  assert.deepEqual(result.comments, { saved: 1, qa: 1, other: 0, untrusted: 0, unlinked: 0, withheld: 0 });
  assert.deepEqual(result.notices, { supplied: 2, unavailable: { count: 0, unsaved: 0, withheld: 0 } });
  assert.deepEqual(result.periods.after, {
    notices: 2, covered: 1, uncovered: 1, reasons: { "no record": 0, "passed later": 1, failed: 0, flaky: 0 }, measured: true, share: 0.5,
  });
  assert.equal(result.periods.before.measured, false);
  assert.equal(result.outside, 0);

  const res = run(EXAMPLE);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /saved comments: 1; 1 QA results, 0 other, 0 untrusted, 0 unlinked, 0 withheld/);
  assert.match(res.stdout, /notices: 2, 2 available; 0 unavailable/);
  assert.match(res.stdout, /after \[2030-01-10T12:00:00\.000Z, 2030-01-11T12:00:00\.000Z\): notices 2, with QA proof when sent 1, without 1 \(50%\); without proof: passed later 1/);
  assert.match(res.stdout, /before .*: unmeasured \(no notices\)/);
});

test("AC-1913073-1: only trusted, verified first lines of the project's own thread become records", () => {
  const result = qaExport({
    ...EXAMPLE,
    notices: [notice(7, "2030-01-10T15:02:00Z")],
    threads: [{
      issue: 7,
      comments: [[
        comment(7, `QA: pass @ ${sha("a")}`, { at: NOTICE_AT, login: "stranger" }), // untrusted author
        comment(7, `QA: pass @ ${sha("a")}`, { at: NOTICE_AT, repository: "other/app" }), // another repository's thread
        comment(8, `QA: pass @ ${sha("a")}`, { at: NOTICE_AT }), // saved under the wrong issue
        comment(7, `Looks good.\nQA: pass @ ${sha("a")}`, { at: NOTICE_AT }), // the QA line is not the first line
      ]],
    }],
  }, TRUST);
  assert.deepEqual(result.comments, { saved: 4, qa: 0, other: 1, untrusted: 1, unlinked: 2, withheld: 0 });
  assert.deepEqual(result.periods.after.reasons, { "no record": 1, "passed later": 0, failed: 0, flaky: 0 });
  assert.equal(result.periods.after.covered, 0);
});

test("AC-1913073-2: a notice with no saved comments or after a withheld comment is unavailable and out of the denominator", () => {
  const missing = {
    ...EXAMPLE,
    notices: [...EXAMPLE.notices, notice(9, NOTICE_AT, sha("b")), notice(10, "2030-01-10T15:05:00Z", sha("c"))],
    threads: [
      ...EXAMPLE.threads,
      // #10's thread holds a comment whose text can't be verified: it may be the proof, so #10 is not measured.
      { issue: 10, comments: [comment(10, `QA: pass @ ${sha("c")}`, { at: "2030-01-10T15:04:00Z", verified: false })] },
    ],
  };
  const result = qaExport(missing, TRUST);
  assert.deepEqual(result.notices, { supplied: 4, unavailable: { count: 2, unsaved: 1, withheld: 1 } });
  assert.equal(result.comments.withheld, 1);
  // The counts are exactly the example's: no unavailable notice is credited or counted without proof.
  assert.deepEqual(result.periods, qaExport(EXAMPLE, TRUST).periods);

  // With the only notice's comments absent, the day is unmeasured, never a measured 0%.
  const alone = qaExport({ ...EXAMPLE, threads: [] }, TRUST);
  assert.deepEqual(alone.notices.unavailable, { count: 2, unsaved: 2, withheld: 0 });
  assert.equal(alone.periods.after.measured, false);
  assert.equal(alone.periods.after.share, null);

  const res = run(missing);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /notices: 4, 2 available; 2 unavailable \(1 with no saved comments, 1 after a withheld comment\)/);
});

test("the command line trusts only the checkout's owner, never the input", () => {
  const hostile = { ...EXAMPLE, owner: "stranger", threads: [{ issue: 7, comments: [comment(7, `QA: pass @ ${sha("a")}`, { login: "stranger" })] }] };
  const res = run(hostile, ["--json"]);
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.equal(out.comments.untrusted, 1);
  assert.equal(out.periods.after.covered, 0);
});

test("the report holds counts only, never the project, issue numbers, SHAs or comment text", () => {
  for (const args of [[], ["--json"]]) {
    const res = run(EXAMPLE, args);
    assert.equal(res.status, 0, res.stderr);
    for (const text of ["acme", "aaaa", "QA: pass", "Secret", "cart"]) assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
  }
});

test("bad input fails with exit 2 and names the field, not the value", () => {
  for (const [input, field] of [
    [{ project: REPO, notices: [], threads: [] }, /cut/],
    [{ cut: "2030-01-10 12:00", project: REPO, notices: [], threads: [] }, /cut/],
    [{ cut: CUT, project: "secret", notices: [], threads: [] }, /project/],
    [{ cut: CUT, project: REPO, threads: [] }, /notices/],
    [{ cut: CUT, project: REPO, notices: [] }, /threads/],
    [{ cut: CUT, project: REPO, notices: [{ issue: 7, sha: "secret", at: NOTICE_AT }], threads: [] }, /notices\[0\]\.sha/],
    [{ cut: CUT, project: REPO, notices: [{ issue: 7, sha: sha("a"), at: "secret-time" }], threads: [] }, /notices\[0\]\.at/],
    [{ cut: CUT, project: REPO, notices: [], threads: [{ issue: 7, comments: [] }, { issue: 7, comments: [] }] }, /threads\[1\]/],
    [{ cut: CUT, project: REPO, notices: [], threads: [{ issue: 7, comments: [comment(7, "x", { at: "secret-time" })] }] }, /threads\[0\]\.comments\[0\]\.created_at/],
  ]) {
    const res = run(input);
    assert.equal(res.status, 2, JSON.stringify(input));
    assert.match(res.stderr, field);
    assert.ok(!/secret/.test(res.stderr), res.stderr);
  }
  assert.equal(run("{not json").status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: safeEnv() }).status, 2);
});
