import assert from "node:assert/strict";
import { closeSync, openSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { reviewRecordId, toLine } from "../src/insights-record.mjs";
import { spawnSync } from "./child.mjs";
import { safeEnv, unixOnly } from "./helpers.mjs";
import { at, carry, mergeMain, reviewed } from "./insights-carry-fakes.mjs";
import { JOB, ME, ME_ID, REVIEW, SCRIPTS, branch, git, json, pathOf, pullOf, put, record, records, run } from "./insights-land-fakes.mjs";
import { rules } from "./pr-rules-fakes.mjs";

function verdict(sha, job, review) {
  const action = job.outcome === "pass" ? "approve" : "request changes";
  return [
    `Code review: ${action} @ ${sha}`,
    ...review.findings.map(({ number, severity }) => `${number}. **${severity}** Update Save`),
    toLine({ ...job, sha }), toLine({ ...review, sha }),
  ].join("\n");
}

function harvest(dir, ...bodies) {
  const comments = bodies.map((body, index) => ({ id: index + 1, user: { login: ME, id: ME_ID }, body }));
  const result = run(dir, ["harvest", "--pr", "40", "--repo", "acme/app"], { "repos/acme/app/issues/40/comments": comments });
  assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}\n${result.calls}`);
}

function weekly(dir, reviewMust) {
  const result = spawnSync(process.execPath, [join(dir, SCRIPTS, "insights-week.mjs"), "--week", "2026-W48", dir], {
    encoding: "utf8", env: safeEnv(), stdio: ["ignore", "pipe", "pipe"],
  });
  assert.equal(result.status, 0, result.stderr);
  const row = result.stdout.split("\n").find((line) => line.startsWith("| All |"));
  assert.equal(row, `| All | | 1 | 0 | ${reviewMust} | 0 | 0 | 0 | ${reviewMust.toFixed(2)} |`);
}

function returnReview(dir, sha, body, env) {
  const path = "returned-verdict.md";
  put(dir, path, body);
  const stdin = openSync(join(dir, path), "r");
  try {
    return run(dir, ["return-review", "--pr", "40", "--sha", sha], {}, { stdin, env });
  } finally {
    closeSync(stdin);
  }
}

function publishReturns(dir) {
  const ref = "chore/insights-2026-11-27-1432";
  const api = "repos/acme/app";
  const opened = run(dir, ["land", "--repo", "acme/app"], {
    [`${api}/pulls?state=open&per_page=100`]: [],
    [`${api}/pulls`]: { number: 77 },
    [`${api}/issues/77/labels`]: [],
  });
  assert.equal(opened.status, 0, opened.stderr);
  assert.equal(opened.stdout, "77\n");
  const head = git(dir, "rev-parse", `refs/remotes/origin/${ref}`);
  const verified = run(dir, ["land", "--verify", "77", "--repo", "acme/app"], {
    [`${api}/pulls/77`]: pullOf(77, ref, head),
  });
  assert.equal(verified.status, 0, verified.stderr);
  assert.equal(verified.stdout.trim(), head);

  const changed = git(dir, "diff", "--name-only", `refs/remotes/origin/main...${head}`).split("\n");
  const files = changed.map((filename) => ({ filename, additions: 14, deletions: 0, status: "added" }));
  const pull = pullOf(77, ref, head, { labels: ["no-issue"] });
  const gated = rules({
    dir, args: ["77", "--repo", "acme/app", "--head", head],
    api: {
      [api]: { owner: { login: ME } },
      [`${api}/pulls/77`]: { ...pull, changed_files: files.length, additions: files.length * 14, deletions: 0 },
      [`${api}/pulls/77/files`]: files,
      ...Object.fromEntries(changed.map((path) => {
        const bytes = Buffer.from(json(records(dir)[path]));
        return [`${api}/contents/${path}?ref=${head}`, { type: "file", size: bytes.length, encoding: "base64", content: bytes.toString("base64") }];
      })),
    },
  });
  assert.equal(gated.status, 0, gated.stderr);
}

test("AC-1177: a fenced legacy rejection still blocks risky-lane carry", unixOnly, () => {
  const fx = reviewed({ held: [] });
  const { dir, from } = fx;
  const rejection = [
    `Code review: request changes @ ${from}`,
    "```",
    toLine({ ...JOB, sha: from, outcome: "fail", send_back: "review-must" }),
    toLine({ ...REVIEW, sha: from, verdict: "changes", must: 1, nice: 0 }),
    "```",
  ].join("\n");
  const approval = [
    `Code review: approve @ ${from}`,
    toLine({ ...JOB, sha: from, at: "2026-11-27T15:00:00.000Z" }),
    toLine({ ...REVIEW, sha: from, at: "2026-11-27T15:00:00.000Z", nice: 0 }),
  ].join("\n");
  harvest(dir, rejection, approval);
  assert.ok(at(dir, from).some((r) => r.kind === "review" && r.verdict === "pass"), "the independent approval was also harvested");
  const refused = carry(dir, from, mergeMain(fx));
  assert.equal(refused.status, 1, refused.stdout);
  assert.match(refused.stderr, /review round 1: changes/);
  assert.match(refused.stderr, /review-code job: fail/);
});

test("AC-1177: carry ignores a return file committed through a regular pull request", unixOnly, () => {
  const fx = reviewed();
  const { dir, seed, from } = fx;
  const job = { ...JOB, sha: from, outcome: "fail", send_back: "review-must" };
  const review = { ...REVIEW, sha: from, verdict: "changes", must: 1, nice: 0 };
  put(dir, pathOf(job), json(job));
  put(dir, pathOf(review, "b1b2b3"), json(review));
  const returned = record("review-return", {
    sha: from, supersedes: [reviewRecordId(review)], review_jobs: [reviewRecordId(job)],
  });
  branch(seed, "main", { [pathOf(returned)]: json(returned) });
  git(seed, "checkout", "-q", "feat/40-share");
  git(seed, "fetch", "-q", "origin");
  git(dir, "pull", "-q", "--ff-only");
  weekly(dir, 1);
  const refused = carry(dir, from, mergeMain(fx));
  assert.equal(refused.status, 1, refused.stdout);
  assert.match(refused.stderr, /review round 1: changes/);
  assert.match(refused.stderr, /review-code job: fail/);
});

test("AC-1177: a returned verdict costs zero builder rounds and its same-head correction carries", unixOnly, () => {
  const { dir, from, seed } = reviewed({ held: [] });
  const rejectedJob = { ...JOB, outcome: "fail", send_back: "review-must" };
  const rejectedReview = { ...REVIEW, verdict: "changes", must: 1, nice: 0, findings: [{
    number: 1, severity: "must fix", category: "regression", location: "app.txt:1",
    expected: "Save", actual: "Store", evidence: "Different words were discussed.",
  }] };
  const returned = verdict(from, rejectedJob, rejectedReview);
  harvest(dir, returned);
  assert.equal(at(dir, from).length, 2, "both returned records can already have been harvested");
  weekly(dir, 1);

  const result = returnReview(dir, from, returned);
  assert.equal(result.status, 0, result.stderr);
  weekly(dir, 0);
  const held = run(dir, ["has-records", "--pr", "40", "--sha", from]);
  assert.equal(held.status, 1, held.stderr);
  assert.match(held.stderr, /no job record/);
  assert.match(held.stderr, /no review record/);
  const beforeRetry = records(dir);
  const retry = returnReview(dir, from, returned, { ONRAILS_NOW: "2026-11-28T12:00:00Z" });
  assert.equal(retry.status, 0, retry.stderr);
  assert.deepEqual(records(dir), beforeRetry, "retrying a return adds no record");

  const to = mergeMain({ dir, from, seed });
  assert.equal(carry(dir, from, to).status, 1, "a return alone supplies no passing verdict");

  const corrected = verdict(from,
    { ...JOB, at: "2026-11-27T15:00:00.000Z" },
    { ...REVIEW, at: "2026-11-27T15:00:00.000Z", nice: 0, findings: [] });
  harvest(dir, returned, corrected);
  weekly(dir, 0);
  const unpublished = carry(dir, from, to);
  assert.equal(unpublished.status, 1, unpublished.stdout);
  assert.match(unpublished.stderr, /review round 1: changes/);
  publishReturns(dir);
  const carried = carry(dir, from, to);
  assert.equal(carried.status, 0, carried.stderr);
  assert.ok(at(dir, to).some((r) => r.kind === "review" && r.verdict === "pass" && r.job === "carry-review"));

  const independent = verdict(from,
    { ...rejectedJob, at: "2026-11-27T16:00:00.000Z" },
    { ...rejectedReview, at: "2026-11-27T16:00:00.000Z", round: 2 });
  harvest(dir, returned, corrected, independent);
  weekly(dir, 1);
  const refused = carry(dir, from, to);
  assert.equal(refused.status, 1, refused.stderr);
  assert.match(refused.stderr, /review round 2: changes/);
  assert.match(refused.stderr, /review-code job: fail/);
  assert.doesNotMatch(refused.stderr, /review round 1: changes/);
});

test("AC-1177: a corrected approval reusing the returned verdict's exact job line can carry", unixOnly, () => {
  const fx = reviewed({ held: [] });
  const { dir, from } = fx;
  const approval = { ...REVIEW, at: "2026-11-27T14:11:00.000Z", nice: 1, findings: [{ severity: "nice to have" }] };
  const returned = verdict(from, JOB, approval);
  harvest(dir, returned);
  const receipt = returnReview(dir, from, returned);
  assert.equal(receipt.status, 0, receipt.stderr);
  publishReturns(dir);

  const corrected = verdict(from, JOB, { ...approval, findings: [{ severity: "nice to have", follow_up: "#41" }] });
  harvest(dir, returned, corrected);
  const check = record("check", {
    sha: from, job: null, tool: null, state: "success", fence: "Fence: bubblewrap",
    commands: [{ name: "pnpm check", result: "pass", seconds: 42 }], failed_step: null, flaky_rerun: false,
  });
  put(dir, pathOf(check), json(check));
  const held = run(dir, ["has-records", "--pr", "40", "--sha", from]);
  assert.equal(held.status, 0, held.stderr);
  const carried = carry(dir, from, mergeMain(fx));
  assert.equal(carried.status, 0, carried.stderr);
});
