// Tests for #2045, round 4: the records-only proof runs in a fresh copy of main's commit and the head, so the verifier's
// own merge attributes, merge drivers and planted objects can't change what it proves, and the copy is removed after.
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { nodeOnly, safeEnv, tmp, unixOnly } from "./helpers.mjs";
import { git } from "./pr-rules-fakes.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/evidence.mjs", import.meta.url));
const BIN = nodeOnly();
const MAIN = "refs/remotes/origin/main";
const NO_CHECKS = "no `Checks:` list in the pull request body";
const BRANCH = "chore/insights-2026-12-07-1015";
const RECORD = "docs/insights/2026-12-07/1015-job-9-abc123.json";
const record = (job) => `${JSON.stringify({ v: 1, kind: "job", at: "2026-12-07T10:15:00.000Z", issue: 7, pr: 9, sha: "a".repeat(40), job, tool: "claude-code", model: "unknown", effort: "unknown", outcome: "finished" }, null, 2)}\n`;

const put = (dir, path, text) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const rev = (dir, name = "HEAD") => git(dir, "rev-parse", name).trim();
const commit = (dir, msg) => {
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", msg);
  return rev(dir);
};
/** verify with a body that has no `Checks:` list, its temp folder `temp` (a new one when not given). */
function verify(dir, sha, temp = tmp("onrails-proof-tmp-")) {
  const file = join(tmp("onrails-body-"), "body.md");
  writeFileSync(file, "Records only, from `insights.mjs land`: 1 file(s) under docs/insights/.\n");
  const env = safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", TMPDIR: temp }, { bins: [BIN] });
  return spawnSync(process.execPath, [SCRIPT, "verify", "9", "--repo", "acme/app", "--sha", sha, "--body-file", file, "--dir", dir], { cwd: dir, encoding: "utf8", env });
}
const notRecordsOnly = (r) => {
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.ok(r.stdout.includes(NO_CHECKS), r.stdout);
  assert.doesNotMatch(r.stdout, /records-only/);
};

/** Main and the branch each add RECORD with other bytes (an add/add conflict for a clean merge), and main adds code.
 * `bend` then changes the verifier's checkout, and the head is a catch-up merge whose tree is what the checkout's own
 * `merge-tree` makes of the two: it exits 0 only when `bend` turned the conflict into a merge. */
function addAdd(bend) {
  const dir = tmp("onrails-records-fresh-");
  git(dir, "init", "-q", "-b", "main");
  put(dir, "src/auth.js", "check(user)\n");
  commit(dir, "base");
  git(dir, "checkout", "-q", "-b", BRANCH);
  put(dir, RECORD, record("branch"));
  const branch = commit(dir, "record");
  git(dir, "checkout", "-q", "main");
  put(dir, RECORD, record("main"));
  put(dir, "src/m.js", "m\n");
  const main = commit(dir, "main adds the same record, and code");
  git(dir, "update-ref", MAIN, "HEAD");
  bend(dir);
  const tree = git(dir, "merge-tree", "--write-tree", branch, main).split("\n")[0];
  const head = git(dir, "commit-tree", tree, "-p", branch, "-p", main, "-m", "catch-up").trim();
  assert.notEqual(git(dir, "rev-parse", `${head}:${RECORD}`).trim(), git(dir, "rev-parse", `${main}:${RECORD}`).trim(), "the head modifies main's record");
  return { dir, head };
}

test("AC-2045-2: WHEN the verifier's .git/info/attributes says merge=union and a catch-up merge holds the union of a record main and the head both add THEN verify exits 1", unixOnly, () => {
  const { dir, head } = addAdd((d) => writeFileSync(join(d, ".git/info/attributes"), "docs/** merge=union\n"));
  notRecordsOnly(verify(dir, head));
});

test("AC-2045-2: WHEN the verifier's local config names a merge driver for records THEN verify exits 1 and the driver's command never runs", unixOnly, () => {
  const marker = join(tmp("onrails-driver-"), "ran");
  const { dir, head } = addAdd((d) => {
    // Shell builtins only, so the driver runs whatever PATH verify gets.
    git(d, "config", "merge.evil.driver", `: > '${marker}'; printf '{}' > %A`);
    writeFileSync(join(d, ".git/info/attributes"), "docs/** merge=evil\n");
  });
  assert.ok(existsSync(marker), "the driver runs in the checkout's own merge");
  rmSync(marker);
  notRecordsOnly(verify(dir, head));
  assert.equal(existsSync(marker), false, "the driver ran during verify");
});

test("AC-2045-2: WHEN an untracked .gitattributes in the verifier's working tree says merge=union for the same catch-up THEN verify exits 1", unixOnly, () => {
  const { dir, head } = addAdd((d) => writeFileSync(join(d, ".gitattributes"), "docs/** merge=union\n"));
  assert.match(git(dir, "status", "--porcelain", "--", ".gitattributes"), /^\?\? \.gitattributes/);
  notRecordsOnly(verify(dir, head));
});

test("AC-2045-2: WHEN a planted loose object in the verifier's checkout holds main's tree under the name of the head's reverted tree THEN verify exits 1", unixOnly, () => {
  const author = tmp("onrails-records-fresh-");
  git(author, "init", "-q", "-b", "main");
  put(author, "src/auth.js", "check(user)\n");
  commit(author, "base");
  put(author, "src/auth.js", "check(user) && admin(user)\n");
  const fix = commit(author, "the security fix");
  const dir = join(tmp("onrails-verifier-"), "v");
  git(author, "clone", "-q", author, dir);
  git(author, "checkout", "-q", "-b", BRANCH);
  put(author, "src/auth.js", "check(user)\n");
  put(author, RECORD, record("build"));
  const head = commit(author, "revert the fix, add a record");
  // The head's src/ is the base's, so the verifier already holds it as a loose object: swap in the bytes of main's.
  const [bad, good] = [`${head}:src`, `${fix}:src`].map((name) => rev(author, name));
  const loose = (oid) => join(dir, ".git/objects", oid.slice(0, 2), oid.slice(2));
  rmSync(loose(bad));
  copyFileSync(loose(good), loose(bad));
  git(dir, "fetch", "-q", "origin", BRANCH);
  assert.equal(git(dir, "show", `${head}:src/auth.js`), "check(user) && admin(user)\n", "the planted object bends plain git's view");
  notRecordsOnly(verify(dir, head));
});

test("#2045 round 4: WHEN verify proves a records-only head, or can't copy one THEN it leaves nothing in its temp folder", unixOnly, () => {
  const dir = tmp("onrails-records-fresh-");
  git(dir, "init", "-q", "-b", "main");
  put(dir, "src/auth.js", "check(user)\n");
  commit(dir, "base");
  git(dir, "update-ref", MAIN, "HEAD");
  git(dir, "checkout", "-q", "-b", BRANCH);
  put(dir, RECORD, record("build"));
  const head = commit(dir, "record");
  const temp = tmp("onrails-proof-tmp-");
  const r = verify(dir, head, temp);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /records-only/);
  assert.deepEqual(readdirSync(temp), []);
  const blob = rev(dir, `${head}:${RECORD}`);
  rmSync(join(dir, ".git/objects", blob.slice(0, 2), blob.slice(2)));
  notRecordsOnly(verify(dir, head, temp));
  assert.deepEqual(readdirSync(temp), []);
});
