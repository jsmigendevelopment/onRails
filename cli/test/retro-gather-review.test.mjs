import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { remoteFixture } from "./retro-gather-fixture.mjs";
import { tmp } from "./helpers.mjs";

for (const missing of ["reviews", "commits"]) {
  test(`AC-1178-2: warns when a merge has zero in-window ${missing} and no other warning applies`, () => {
    const { dir, seed, gitIn, publish, runGather, commit, writeRecord } = remoteFixture();
    const prs = join(dir, "prs.json");
    writeFileSync(prs, JSON.stringify([{ number: 10, createdAt: "2026-11-27T10:00:00Z", mergedAt: "2026-11-28T09:00:00Z" }]));
    const reviewAt = missing === "reviews" ? "2026-11-27T23:00:00Z" : "2026-11-28T08:00:00Z";
    writeRecord(reviewAt, "review", "pr=10", `sha=${"a".repeat(40)}`, "round=1", "verdict=pass", "must=0", "nice=0");
    if (missing === "reviews") {
      commit(seed, "2026-11-28T09:00:00Z", "merge");
      publish();
      gitIn(dir, "pull", "--quiet", "--ff-only");
    }

    const plain = runGather("--prs", prs);
    const warning = `warning: merged pull requests but no in-window ${missing}`;
    assert.equal(plain.status, 0, plain.stderr);
    assert.equal(plain.stderr, "");
    assert.match(plain.stdout, /^merged pull requests: 1\b/m);
    assert.match(plain.stdout, new RegExp(`^${missing}: 0\\b`, "m"));
    assert.deepEqual(plain.stdout.split("\n").filter((line) => line.startsWith("warning:")), [warning]);

    const json = runGather("--prs", prs, "--json");
    assert.equal(json.status, 0, json.stderr);
    const data = JSON.parse(json.stdout);
    assert.equal(data.behind, 0);
    assert.equal(data.recordsNotLanded, 0);
    assert.equal(data.commits.length, missing === "commits" ? 0 : 1);
    assert.equal(data.insights.reviews.total, missing === "reviews" ? 0 : 1);
    assert.equal(json.stderr, warning + "\n");
  });
}

test("AC-1178-3: a directory named origin cannot replace a configured remote", () => {
  const { dir, seed, gitIn, runGather, commit } = remoteFixture();
  commit(dir, "2026-11-28T10:00:00Z", "local commit");
  gitIn(dir, "remote", "remove", "origin");
  gitIn(dir, "clone", "--quiet", "--bare", seed, "origin");

  const out = runGather("--json");
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stderr, "warning: could not fetch the default branch from origin. Using local HEAD.\n");
  const data = JSON.parse(out.stdout);
  assert.equal(data.behind, null);
  assert.deepEqual(data.commits.map((c) => c.subject), ["local commit"]);
});

test("AC-1178-1: fetching with a configured local branch destination preserves its tip", () => {
  const { dir, seed, gitIn, publish, runGather, commit } = remoteFixture();
  gitIn(dir, "branch", "archive");
  const archive = gitIn(dir, "rev-parse", "refs/heads/archive");
  gitIn(dir, "config", "remote.origin.fetch", "+refs/heads/main:refs/heads/archive");
  commit(seed, "2026-11-28T09:00:00Z", "remote commit");
  const tip = gitIn(seed, "rev-parse", "HEAD");
  publish();

  const out = runGather("--json");
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stderr, "");
  const data = JSON.parse(out.stdout);
  assert.equal(data.behind, 1);
  assert.deepEqual(data.commits.map((c) => c.sha), [tip]);
  assert.equal(gitIn(dir, "rev-parse", "refs/remotes/origin/main"), tip);
  assert.equal(gitIn(dir, "rev-parse", "refs/heads/archive"), archive);
});

test("AC-1178-1: configured pruning preserves a local tag absent from origin", () => {
  const { dir, seed, gitIn, publish, runGatherFrom, commit } = remoteFixture();
  gitIn(dir, "tag", "local-only");
  const tag = gitIn(dir, "rev-parse", "refs/tags/local-only");
  gitIn(dir, "config", "fetch.prune", "true");
  gitIn(dir, "config", "fetch.pruneTags", "true");
  commit(seed, "2026-11-28T09:00:00Z", "remote commit");
  publish();

  const trace = join(dir, "git-trace.jsonl");
  const out = runGatherFrom(dir, { GIT_TRACE2_EVENT: trace }, "--json");
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stderr, "");
  assert.equal(JSON.parse(out.stdout).behind, 1);
  assert.equal(gitIn(dir, "tag", "--list", "local-only"), "local-only");
  assert.equal(gitIn(dir, "rev-parse", "refs/tags/local-only"), tag);
  // Git versions differ in when they apply configured tag pruning to an explicit refspec.
  const events = readFileSync(trace, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  const fetch = events.find((e) => e.event === "start" && e.argv[1] === "fetch");
  assert.ok(fetch?.argv.includes("--no-prune"), "fetch disables configured pruning");
  assert.ok(fetch.argv.includes("--no-prune-tags"), "fetch disables configured tag pruning");
});

test("AC-1178-1: --dir confines Git calls despite inherited repository variables", () => {
  const other = remoteFixture();
  const otherRef = other.gitIn(other.dir, "rev-parse", "refs/remotes/origin/main");
  other.commit(other.seed, "2026-11-28T10:00:00Z", "other remote commit");
  other.publish();

  const { dir, seed, gitIn, publish, runGatherFrom, commit } = remoteFixture();
  commit(seed, "2026-11-28T09:00:00Z", "requested remote commit");
  const tip = gitIn(seed, "rev-parse", "HEAD");
  publish();
  const inherited = {
    GIT_DIR: join(other.dir, ".git"),
    GIT_WORK_TREE: other.dir,
    GIT_INDEX_FILE: join(other.dir, ".git", "index"),
    GIT_COMMON_DIR: join(other.dir, ".git"),
  };
  const trace = join(other.dir, "git-trace.jsonl");
  const out = runGatherFrom(other.dir, {
    ...inherited, GIT_TRACE2_EVENT: trace, GIT_TRACE2_ENV_VARS: Object.keys(inherited).join(","),
  }, "--dir", dir, "--json");

  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stderr, "");
  const data = JSON.parse(out.stdout);
  assert.deepEqual(data.commits.map((c) => c.sha), [tip]);
  assert.equal(data.behind, 1);
  assert.equal(gitIn(dir, "rev-parse", "refs/remotes/origin/main"), tip);
  assert.equal(other.gitIn(other.dir, "rev-parse", "refs/remotes/origin/main"), otherRef);
  const events = readFileSync(trace, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  const directCalls = events.filter((e) => !e.sid.includes("/"));
  assert.ok(directCalls.some((e) => e.event === "cmd_name" && e.name === "fetch"));
  assert.deepEqual(directCalls.filter((e) => e.event === "def_param" && Object.hasOwn(inherited, e.param)), []);
});

test("AC-1178-1: without --dir, GIT_DIR selects the repository from outside the checkout", () => {
  const { dir, gitIn, runGatherFrom, commit } = remoteFixture();
  gitIn(dir, "remote", "remove", "origin");
  commit(dir, "2026-11-28T09:00:00Z", "commit in the selected repository");
  const tip = gitIn(dir, "rev-parse", "HEAD");
  const outside = tmp("onrails-retro-outside-");

  const out = runGatherFrom(outside, { GIT_DIR: join(dir, ".git"), GIT_CEILING_DIRECTORIES: dirname(outside) }, "--json");
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).commits.map((c) => c.sha), [tip]);
});
