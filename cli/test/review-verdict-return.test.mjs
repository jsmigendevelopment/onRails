import assert from "node:assert/strict";
import { closeSync, openSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { toLine } from "../src/insights-record.mjs";
import { spawnSync } from "./child.mjs";
import { safeEnv, unixOnly } from "./helpers.mjs";
import { at, carry, mergeMain, reviewed } from "./insights-carry-fakes.mjs";
import { JOB, ME, ME_ID, REVIEW, SCRIPTS, put, records, run } from "./insights-land-fakes.mjs";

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
