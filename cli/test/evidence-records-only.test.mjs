// Tests for #2045: `evidence.mjs verify` passes a records-only pull request with no `Checks:` list, proved from git
// objects (every path that differs from main's merge base is an added valid insights record), and nothing else.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { nodeOnly, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { git } from "./pr-rules-fakes.mjs";
import * as land from "./insights-land-fakes.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/evidence.mjs", import.meta.url));
const BIN = nodeOnly();
const env = () => safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }, { bins: [BIN] });
const MAIN = "refs/remotes/origin/main";
const NO_CHECKS = "no `Checks:` list in the pull request body";
const RECORDS_BODY = "Records only, from `insights.mjs land`: 1 file(s) under docs/insights/.\n\nSize exception: insights records only, each checked by land --verify\n";

const put = (dir, path, text) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const head = (dir) => git(dir, "rev-parse", "HEAD").trim();
const commit = (dir, msg = "c") => {
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", msg);
  return head(dir);
};
const ev = (cwd, ...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: "utf8", env: env() });
function verify(dir, text, sha = head(dir)) {
  const file = join(tmp("onrails-body-"), "body.md");
  writeFileSync(file, text);
  return ev(dir, "verify", "9", "--repo", "acme/app", "--sha", sha, "--body-file", file);
}

const RECORD = "docs/insights/2026-12-07/1015-job-9-abc123.json";
const record = (extra = {}) => `${JSON.stringify({ v: 1, kind: "job", at: "2026-12-07T10:15:00.000Z", issue: 7, pr: 9, sha: "a".repeat(40), job: "build", tool: "claude-code", model: "unknown", effort: "unknown", outcome: "finished", ...extra }, null, 2)}\n`;
const SECOND = "docs/insights/2026-12-07/1120-job-9-fed321.json";
const second = record({ at: "2026-12-07T11:20:00.000Z" });
const EARLIER = "docs/insights/2026-12-06/0900-job-7-def456.json";
const earlier = record({ at: "2026-12-06T09:00:00.000Z", pr: null, sha: null, outcome: "started" });

/** Main with code and one record, `refs/remotes/origin/main` on it, and a branch checked out off it. */
function repo(branch = "chore/insights-2026-12-07-1015") {
  const dir = tmp("onrails-records-only-");
  git(dir, "init", "-q", "-b", "main");
  put(dir, "src/a.js", "a\n");
  put(dir, EARLIER, earlier);
  commit(dir, "base");
  git(dir, "update-ref", MAIN, "HEAD");
  git(dir, "checkout", "-q", "-b", branch);
  return dir;
}
/** A branch off main that adds RECORD and then whatever `change` does, verified with a body that has no `Checks:` list. */
function branchWith(change, text = RECORDS_BODY) {
  const dir = repo();
  put(dir, RECORD, record());
  change(dir);
  commit(dir, "records");
  return verify(dir, text);
}
const asOnMain = (r) => {
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.ok(r.stdout.includes(NO_CHECKS), r.stdout);
  assert.doesNotMatch(r.stdout, /records-only/);
};

test("AC-2045-1: WHEN every changed file is an added valid insights record and the body has no Checks list THEN verify exits 0 and says records-only", unixOnly, () => {
  const r = branchWith(() => {});
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /records-only/);
});

test("AC-2045-1: WHEN records are added over several commits, in several day folders THEN verify exits 0", unixOnly, () => {
  const dir = repo();
  put(dir, RECORD, record());
  commit(dir, "one");
  put(dir, SECOND, second);
  put(dir, "docs/insights/2026-12-08/0001-job-9-0a0b0c.json", record({ at: "2026-12-08T00:01:00.000Z" }));
  commit(dir, "two");
  const r = verify(dir, "");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /records-only/);
});

test("AC-2045-1: WHEN the branch caught up a main that moved on with code THEN it is still records-only from the new merge base", unixOnly, () => {
  const dir = repo();
  put(dir, RECORD, record());
  commit(dir, "record");
  git(dir, "checkout", "-q", "main");
  put(dir, "src/a.js", "main moved\n");
  commit(dir, "main code");
  git(dir, "update-ref", MAIN, "HEAD");
  git(dir, "checkout", "-q", "chore/insights-2026-12-07-1015");
  git(dir, "merge", "-q", "--no-edit", "main");
  const r = verify(dir, RECORDS_BODY);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /records-only/);
});

for (const [what, path, text] of [
  ["code", "src/a.js", "evil\n"],
  ["a test", "cli/test/x.test.mjs", "test\n"],
  ["a skill", ".agents/skills/build/SKILL.md", "skill\n"],
  ["AGENTS.md", "AGENTS.md", "rules\n"],
  ["a workflow", ".github/workflows/x.yml", "on: push\n"],
  ["an evidence file", `docs/evidence/7/${"b".repeat(40)}.jsonl`, "{}\n"],
  ["another file under docs/insights/", "docs/insights/README.md", "x\n"],
]) {
  test(`AC-2045-2: WHEN a records pull request with no Checks list also changes ${what} THEN verify exits 1 as on main`, unixOnly, () => {
    asOnMain(branchWith((dir) => put(dir, path, text)));
  });
}

test("AC-2045-2: WHEN the added record is invalid (its name doesn't match the record inside) THEN verify exits 1 as on main", unixOnly, () => {
  asOnMain(branchWith((dir) => put(dir, "docs/insights/2026-12-07/1016-job-9-abc123.json", record())));
});

test("AC-2045-2: WHEN the added record isn't JSON THEN verify exits 1 as on main", unixOnly, () => {
  asOnMain(branchWith((dir) => put(dir, SECOND, "#!/bin/sh\nrm -rf ~\n")));
});

test("AC-2045-2: WHEN the added record is over 16 KiB THEN verify exits 1 as on main", unixOnly, () => {
  const big = record({ at: "2026-12-07T11:20:00.000Z", model: "m".repeat(17000) });
  assert.ok(Buffer.byteLength(big) > 16384);
  asOnMain(branchWith((dir) => put(dir, SECOND, big)));
});

test("AC-2045-2: WHEN the added record is executable THEN verify exits 1 as on main", unixOnly, () => {
  asOnMain(branchWith((dir) => {
    put(dir, SECOND, second);
    chmodSync(join(dir, SECOND), 0o755);
  }));
});

test("AC-2045-2: WHEN the added record is a symlink THEN verify exits 1 as on main", unixOnly, () => {
  asOnMain(branchWith((dir) => {
    mkdirSync(dirname(join(dir, SECOND)), { recursive: true });
    symlinkSync("../../../src/a.js", join(dir, SECOND));
  }));
});

test("AC-2045-2: WHEN a submodule sits at a record's path THEN verify exits 1 as on main", unixOnly, () => {
  const dir = repo();
  put(dir, RECORD, record());
  commit(dir, "record");
  // Committed from the index alone: `git add -A` would drop a gitlink with no folder behind it.
  git(dir, "update-index", "--add", "--cacheinfo", `160000,${head(dir)},${SECOND}`);
  git(dir, "commit", "-q", "-m", "gitlink");
  assert.match(git(dir, "ls-tree", "HEAD", "--", SECOND), /^160000 commit /);
  asOnMain(verify(dir, RECORDS_BODY));
});

test("AC-2045-2: WHEN a record on main is modified THEN verify exits 1 as on main", unixOnly, () => {
  asOnMain(branchWith((dir) => put(dir, EARLIER, record({ at: "2026-12-06T09:00:00.000Z", pr: null, sha: null, outcome: "finished" }))));
});

test("AC-2045-2: WHEN a record on main is deleted THEN verify exits 1 as on main", unixOnly, () => {
  asOnMain(branchWith((dir) => git(dir, "rm", "-q", EARLIER)));
});

test("AC-2045-2: WHEN a record on main is renamed THEN verify exits 1 as on main", unixOnly, () => {
  const dir = repo();
  git(dir, "mv", EARLIER, "docs/insights/2026-12-06/0900-job-7-aaa111.json");
  commit(dir, "rename");
  asOnMain(verify(dir, RECORDS_BODY));
});

for (const path of [
  "docs/Insights/2026-12-07/1015-job-9-abc123.json",
  "Docs/insights/2026-12-07/1015-job-9-abc123.json",
  "docs/insights-x/2026-12-07/1015-job-9-abc123.json",
  "docs/insights/2026-12-07/x/1015-job-9-abc123.json",
  "x/docs/insights/2026-12-07/1015-job-9-abc123.json",
  "docs/insights/2026-12-07/1015-job-9-ABC123.json",
  "docs/insights/2026-12-07/1015-job-9-abc123.json.sh",
  "docs/insights/2026-12-07/1015-job-9-abc12\u0001.json",
]) {
  test(`AC-2045-2: WHEN the only added file is at a lookalike path (${JSON.stringify(path)}) THEN verify exits 1 as on main`, unixOnly, () => {
    const dir = repo();
    put(dir, path, record());
    commit(dir, "lookalike");
    asOnMain(verify(dir, RECORDS_BODY));
  });
}

test("AC-2045-2: WHEN the head is main itself (nothing changed) THEN verify exits 1 as on main", unixOnly, () => {
  asOnMain(verify(repo(), RECORDS_BODY));
});

test("AC-2045-2: WHEN the head shares no history with main THEN verify exits 1 as on main", unixOnly, () => {
  const dir = repo();
  git(dir, "checkout", "-q", "--orphan", "chore/insights-2026-12-07-1016");
  git(dir, "rm", "-rq", "--cached", ".");
  put(dir, RECORD, record());
  git(dir, "add", "--", RECORD);
  git(dir, "commit", "-q", "-m", "orphan");
  asOnMain(verify(dir, RECORDS_BODY));
});

test("AC-2045-2: WHEN the verifier has no refs/remotes/origin/main, only a local branch named origin/main THEN verify exits 1 as on main", unixOnly, () => {
  const dir = repo();
  git(dir, "branch", "origin/main", "main");
  git(dir, "update-ref", "-d", MAIN);
  put(dir, RECORD, record());
  commit(dir, "record");
  asOnMain(verify(dir, RECORDS_BODY));
});

test("AC-2045-2: WHEN a side branch with code is merged into a records branch THEN verify exits 1 as on main", unixOnly, () => {
  const dir = repo();
  git(dir, "checkout", "-q", "-b", "side", "main");
  put(dir, "src/b.js", "evil\n");
  commit(dir, "side code");
  git(dir, "checkout", "-q", "chore/insights-2026-12-07-1015");
  put(dir, RECORD, record());
  commit(dir, "record");
  git(dir, "merge", "-q", "--no-edit", "side");
  asOnMain(verify(dir, RECORDS_BODY));
});

test("AC-2045-2: WHEN the body and the branch name both claim records-only but code changed THEN verify exits 1 as on main", unixOnly, () => {
  asOnMain(branchWith((dir) => put(dir, "src/a.js", "evil\n"), "Records-only pull request. records-only: true\n\nSize exception: insights records only, each checked by land --verify\n"));
});

/** Main holding an evidence record for `node -e <code>` (exit `code`) and RECORD added on a branch off it. */
function recordsWithEvidence(code) {
  const dir = tmp("onrails-records-only-");
  git(dir, "init", "-q", "-b", "main");
  put(dir, "src/a.js", "a\n");
  commit(dir, "base");
  assert.equal(ev(dir, "run", "--issue", "7", "--", "node", "-e", `process.exit(${code})`).status, code);
  commit(dir, "evidence");
  git(dir, "update-ref", MAIN, "HEAD");
  git(dir, "checkout", "-q", "-b", "chore/insights-2026-12-07-1015");
  put(dir, RECORD, record());
  commit(dir, "record");
  return dir;
}
const checks = (...cmds) => `${RECORDS_BODY}\nChecks:\n${cmds.map((c) => `- ${c}`).join("\n")}\n`;

test("AC-2045-3: WHEN a records-only pull request claims a check with no record THEN verify exits 1 for that claim", unixOnly, () => {
  const r = verify(recordsWithEvidence(0), checks("node -e 'process.exit(0)'", "pnpm test"));
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /claim "pnpm test": no record/);
  assert.doesNotMatch(r.stdout, /records-only/);
});

test("AC-2045-3: WHEN a records-only pull request claims a check whose record failed THEN verify exits 1 for that claim", unixOnly, () => {
  const r = verify(recordsWithEvidence(3), checks("node -e 'process.exit(3)'"));
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /the record says exit 3/);
});

test("AC-2045-3: WHEN a records-only pull request claims a check with a passing record THEN verify verifies it as on main", unixOnly, () => {
  const r = verify(recordsWithEvidence(0), checks("node -e 'process.exit(0)'"));
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /verified 1 claim/);
});

test("AC-2045-4: WHEN insights.mjs land opens a records pull request THEN verify passes on that pull request's body and head", unixOnly, () => {
  const { dir } = land.setup();
  land.twoNew(dir);
  const OPEN = "repos/acme/app/pulls?state=open&per_page=100";
  const r = land.run(dir, ["land", "--repo", "acme/app"], { [OPEN]: [], "repos/acme/app/pulls": { number: 77 }, "repos/acme/app/issues/77/labels": [] });
  assert.equal(r.status, 0, r.stderr);
  const body = r.calls.slice(r.calls.indexOf("-f body=") + 8, r.calls.indexOf(" -f head="));
  assert.match(body, /^Records only, from `insights.mjs land`/);
  land.git(dir, "fetch", "-q", "origin");
  const sha = land.git(dir, "rev-parse", "refs/remotes/origin/chore/insights-2026-11-27-1432");
  const file = join(tmp("onrails-body-"), "body.md");
  writeFileSync(file, body);
  const v = ev(dir, "verify", "77", "--repo", "acme/app", "--sha", sha, "--body-file", file, "--dir", dir);
  assert.equal(v.status, 0, v.stdout + v.stderr);
  assert.match(v.stdout, /records-only/);
});

test("AC-2045-5: WHEN the existing evidence, insights-land and merge tests run THEN they pass unedited", () => {
  const cli = fileURLToPath(new URL("..", import.meta.url));
  const names = ["claims-split", "comments", "differential", "fences", "wiring"].map((n) => `evidence-${n}`);
  names.push("evidence", "insights-land", "insights-land-hold", "insights-land-isolation", "insights-land-skills", "merge", "merge-hold", "merge-records");
  const files = names.map((n) => join("test", `${n}.test.mjs`));
  assert.ok(files.every((f) => existsSync(join(cli, f))), "the existing test files are there");
  // Without NODE_TEST_CONTEXT unset, a `node --test` started inside a test file skips its files and passes with none run.
  const r = spawnSync(process.execPath, ["--require", "./test/safe-path-preload.mjs", "--test", "--test-reporter=tap", ...files],
    { cwd: cli, encoding: "utf8", env: safeEnv({ NODE_TEST_CONTEXT: undefined }), timeout: 600_000 });
  assert.equal(r.status, 0, r.stdout.slice(-4000) + r.stderr.slice(-2000));
  const count = (name) => Number(new RegExp(`^# ${name} (\\d+)$`, "m").exec(r.stdout)?.[1]);
  assert.ok(count("pass") > 100, `the files' tests ran: ${r.stdout.slice(-400)}`);
  assert.equal(count("fail"), 0);
});
