// Tests for #2045, round 2: a records-only head is proved commit by commit against the verifier's exact
// refs/remotes/origin/main, so a stale main ref, a reverted change, a lookalike ref, diff.ignoreSubmodules or a replace
// ref can't pass code as records-only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { nodeOnly, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { git } from "./pr-rules-fakes.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/evidence.mjs", import.meta.url));
const BIN = nodeOnly();
const env = () => safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }, { bins: [BIN] });
const MAIN = "refs/remotes/origin/main";
const NO_CHECKS = "no `Checks:` list in the pull request body";
const BODY = "Records only, from `insights.mjs land`: 1 file(s) under docs/insights/.\n";
const RECORD = "docs/insights/2026-12-07/1015-job-9-abc123.json";
const record = () => `${JSON.stringify({ v: 1, kind: "job", at: "2026-12-07T10:15:00.000Z", issue: 7, pr: 9, sha: "a".repeat(40), job: "build", tool: "claude-code", model: "unknown", effort: "unknown", outcome: "finished" }, null, 2)}\n`;

const put = (dir, path, text) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const head = (dir, rev = "HEAD") => git(dir, "rev-parse", rev).trim();
const commit = (dir, msg = "c") => {
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", msg);
  return head(dir);
};
function verify(dir, sha = head(dir)) {
  const file = join(tmp("onrails-body-"), "body.md");
  writeFileSync(file, BODY);
  return spawnSync(process.execPath, [SCRIPT, "verify", "9", "--repo", "acme/app", "--sha", sha, "--body-file", file, "--dir", dir], { cwd: dir, encoding: "utf8", env: env() });
}
const notRecordsOnly = (r) => {
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.ok(r.stdout.includes(NO_CHECKS), r.stdout);
  assert.doesNotMatch(r.stdout, /records-only/);
};

/** Main with code, `refs/remotes/origin/main` on it, and a records branch checked out off it. */
function repo() {
  const dir = tmp("onrails-records-history-");
  git(dir, "init", "-q", "-b", "main");
  put(dir, "src/auth.js", "check(user)\n");
  commit(dir, "base");
  git(dir, "update-ref", MAIN, "HEAD");
  git(dir, "checkout", "-q", "-b", "chore/insights-2026-12-07-1015");
  return dir;
}

test("AC-2045-2: WHEN the verifier's main ref is stale and the head reverts a newer main fix and adds a record THEN verify exits 1", unixOnly, () => {
  const remote = tmp("onrails-remote-");
  git(remote, "init", "-q", "-b", "main");
  put(remote, "src/auth.js", "check(user)\n");
  commit(remote, "M1");
  const verifier = join(tmp("onrails-verifier-"), "v");
  git(remote, "clone", "-q", remote, verifier);
  put(remote, "src/auth.js", "check(user) && checkAdmin(user)\n");
  commit(remote, "M2: the security fix");
  git(remote, "checkout", "-q", "-b", "pr-branch");
  git(remote, "revert", "--no-edit", "HEAD");
  put(remote, RECORD, record());
  const sha = commit(remote, "records");
  git(remote, "update-ref", "refs/pull/9/head", sha);
  // As coordinate 6.1.2 does: only the head is fetched, so the verifier's main ref still says M1.
  git(verifier, "fetch", "-q", "origin", "pull/9/head");
  assert.notEqual(head(verifier, MAIN), head(remote, "main"));
  notRecordsOnly(verify(verifier, sha));
});

test("AC-2045-2: WHEN the head commits code, reverts it and then adds a record THEN verify exits 1", unixOnly, () => {
  const dir = repo();
  put(dir, "src/auth.js", "evil\n");
  commit(dir, "P");
  git(dir, "revert", "--no-edit", "HEAD");
  put(dir, RECORD, record());
  commit(dir, "record");
  notRecordsOnly(verify(dir));
});

test("AC-2045-2: WHEN a catch-up merge of main also edits code THEN verify exits 1", unixOnly, () => {
  const dir = repo();
  put(dir, RECORD, record());
  commit(dir, "record");
  git(dir, "checkout", "-q", "main");
  put(dir, "src/b.js", "main moved\n");
  commit(dir, "main code");
  git(dir, "update-ref", MAIN, "HEAD");
  git(dir, "checkout", "-q", "chore/insights-2026-12-07-1015");
  git(dir, "merge", "-q", "--no-commit", "main");
  put(dir, "src/auth.js", "evil\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "--no-edit");
  notRecordsOnly(verify(dir));
});

for (const ref of [`refs/tags/${MAIN}`, `refs/heads/${MAIN}`]) {
  test(`AC-2045-2: WHEN there is no ${MAIN}, only the lookalike ${ref} THEN verify exits 1`, unixOnly, () => {
    const dir = repo();
    git(dir, "update-ref", ref, MAIN);
    git(dir, "update-ref", "-d", MAIN);
    put(dir, RECORD, record());
    commit(dir, "record");
    notRecordsOnly(verify(dir));
  });
}

test("AC-2045-2: WHEN the verifier's config sets diff.ignoreSubmodules=all and the head adds a gitlink beside a record THEN verify exits 1", unixOnly, () => {
  const dir = repo();
  put(dir, RECORD, record());
  commit(dir, "record");
  // Committed from the index alone: `git add -A` would drop a gitlink with no folder behind it.
  git(dir, "update-index", "--add", "--cacheinfo", `160000,${head(dir)},vendor/lib`);
  git(dir, "commit", "-q", "-m", "gitlink");
  git(dir, "config", "diff.ignoreSubmodules", "all");
  notRecordsOnly(verify(dir));
});

test("AC-2045-2: WHEN a refs/replace/ entry swaps the code commit for a records-only one THEN verify exits 1", unixOnly, () => {
  const dir = repo();
  put(dir, RECORD, record());
  put(dir, "src/auth.js", "evil\n");
  const real = commit(dir, "record and code");
  git(dir, "checkout", "-q", "-b", "decoy", MAIN);
  put(dir, RECORD, record());
  const decoy = commit(dir, "record only");
  git(dir, "replace", real, decoy);
  notRecordsOnly(verify(dir, real));
});
