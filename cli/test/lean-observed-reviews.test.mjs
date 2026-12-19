// #3092 slice 3: scripts/lean/observed-reviews.mjs matches supplied review requests to timely, independent verdicts at
// the requested full revision, by project and PR, and keeps requests with missing evidence out of the denominator.
// Synthetic samples only: every project, login and sha here is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";
import { observeReviews } from "../../scripts/lean/observed-reviews.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/observed-reviews.mjs", import.meta.url));
const HEAD_A = "a".repeat(40);
const HEAD_B_OLD = "b".repeat(40);
const HEAD_B_NEW = "c".repeat(40);

const request = (over) => ({ project: "acme/app", builder: "builder-bot", reviewer: "reviewer-bot", requestedAt: "2026-12-10T10:00:00Z", ...over });
const verdict = (over) => ({ project: "acme/app", author: "reviewer-bot", createdAt: "2026-12-10T11:00:00Z", updatedAt: "2026-12-10T11:00:00Z", ...over });

// Request 0 has a timely independent verdict at its full sha; request 1 only has a verdict at an earlier head.
const EXAMPLE = {
  requests: [request({ pr: 12, sha: HEAD_A }), request({ pr: 13, sha: HEAD_B_NEW })],
  verdicts: [
    verdict({ pr: 12, body: `Code review: approve @ ${HEAD_A}\n\nLooks right.` }),
    verdict({ pr: 13, body: `Code review: request changes @ ${HEAD_B_OLD}\n\nOne fix.` }),
  ],
};

function run(input, ...flags) {
  const file = join(tmp("onrails-observed-reviews-"), "input.json");
  writeFileSync(file, JSON.stringify(input));
  return spawnSync(process.execPath, [SCRIPT, ...flags, file], { encoding: "utf8" });
}

test("AC-1913223-1: one covered request of two, the other only verdicted at an earlier head", () => {
  const result = observeReviews(EXAMPLE);
  assert.deepEqual(result.counts, { requests: 2, unavailable: 0, measured: 2, covered: 1, stale: 1, untimely: 0, notIndependent: 0, none: 0 });
  assert.deepEqual(result.requests.covered, [0]);
  assert.deepEqual(result.requests.stale, [1]);
  const cli = run(EXAMPLE);
  assert.equal(cli.status, 0);
  assert.equal(cli.stdout, "requests 2, unavailable 0, measured 2, covered 1 of 2\nstale 1, untimely 0, not independent 0, none 0\n");
  assert.doesNotMatch(cli.stdout, /reviewer-bot|builder-bot|acme|aaaa/);
});

test("AC-1913223-1: a verdict only counts on the same project and PR, from the reviewer, timely and unedited", () => {
  const requests = [request({ pr: 12, sha: HEAD_A })];
  const body = `Code review: approve @ ${HEAD_A}`;
  const status = (v) => observeReviews({ requests, verdicts: [verdict({ pr: 12, body, ...v })] }).counts;
  assert.equal(status({}).covered, 1);
  assert.equal(status({ project: "acme/other" }).none, 1);
  assert.equal(status({ pr: 99 }).none, 1);
  assert.equal(status({ author: "someone-else" }).none, 1);
  assert.equal(status({ author: "builder-bot" }).none, 1);
  assert.equal(status({ updatedAt: "2026-12-10T12:00:00Z" }).none, 1);
  assert.equal(status({ body: `Code review: approve @ ${HEAD_A.slice(0, 7)}` }).none, 1);
  assert.equal(status({ body: `Security review: approve @ ${HEAD_A}` }).none, 1);
  // Half-open day [requestedAt, requestedAt + 24h): the start counts, the end and anything before do not.
  const at = (t) => status({ createdAt: t, updatedAt: t });
  assert.equal(at("2026-12-10T10:00:00Z").covered, 1);
  assert.equal(at("2026-12-11T09:59:59Z").covered, 1);
  assert.equal(at("2026-12-11T10:00:00Z").untimely, 1);
  assert.equal(at("2026-12-10T09:59:59Z").untimely, 1);
});

test("AC-1913223-1: a reviewer who is the builder is not independent and never covers", () => {
  const input = { requests: [request({ pr: 12, sha: HEAD_A, reviewer: "builder-bot" })], verdicts: [verdict({ pr: 12, author: "builder-bot", body: `Code review: approve @ ${HEAD_A}` })] };
  assert.deepEqual(observeReviews(input).counts, { requests: 1, unavailable: 0, measured: 1, covered: 0, stale: 0, untimely: 0, notIndependent: 1, none: 0 });
});

test("AC-1913223-2: a request missing an input is unavailable and stays out of the denominator", () => {
  const input = { ...EXAMPLE, requests: [...EXAMPLE.requests, request({ pr: 14, sha: HEAD_A, reviewer: undefined })] };
  const result = observeReviews(input);
  assert.deepEqual(result.counts, { requests: 3, unavailable: 1, measured: 2, covered: 1, stale: 1, untimely: 0, notIndependent: 0, none: 0 });
  assert.deepEqual(result.requests.unavailable, [2]);
  const cli = run(input);
  assert.equal(cli.status, 0);
  assert.equal(cli.stdout, "requests 3, unavailable 1, measured 2, covered 1 of 2\nstale 1, untimely 0, not independent 0, none 0\nunavailable (missing evidence): requests[2]\n");
});

test("AC-1913223-2: without any verdict records every request is unavailable, never a pass or a miss", () => {
  const result = observeReviews({ requests: EXAMPLE.requests });
  assert.deepEqual(result.counts, { requests: 2, unavailable: 2, measured: 0, covered: 0, stale: 0, untimely: 0, notIndependent: 0, none: 0 });
  const cli = run({ requests: EXAMPLE.requests });
  assert.equal(cli.status, 0);
  assert.equal(cli.stdout, "requests 2, unavailable 2, measured 0, covered 0 of 0\nno verdicts supplied: every request is unavailable\n");
});

test("bad input exits 2 and names a field path, never a value", () => {
  const short = run({ requests: [request({ pr: 12, sha: "abc1234" })], verdicts: [] });
  assert.equal(short.status, 2);
  assert.equal(short.stderr, "observed-reviews: input.requests[0].sha: unexpected value\n");
  const local = run({ requests: [], verdicts: [verdict({ pr: 1, body: "x", createdAt: "2026-12-10T11:00:00+02:00" })] });
  assert.equal(local.status, 2);
  assert.match(local.stderr, /input\.verdicts\[0\]\.createdAt/);
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" }).status, 2);
});

test("--json prints the same counts", () => {
  const cli = run(EXAMPLE, "--json");
  assert.equal(cli.status, 0);
  assert.equal(JSON.parse(cli.stdout).counts.covered, 1);
});
