// Tests for #2045, round 3: nothing in the verifier's checkout bends the history the records-only proof reads. A grafts
// file, a patched commit-graph or a shallow clone fails closed, and so does a criss-cross history (two merge bases).
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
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
const RECORD = "docs/insights/2026-12-07/1015-job-9-abc123.json";
const record = () => `${JSON.stringify({ v: 1, kind: "job", at: "2026-12-07T10:15:00.000Z", issue: 7, pr: 9, sha: "a".repeat(40), job: "build", tool: "claude-code", model: "unknown", effort: "unknown", outcome: "finished" }, null, 2)}\n`;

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
function verify(dir) {
  const file = join(tmp("onrails-body-"), "body.md");
  writeFileSync(file, "Records only, from `insights.mjs land`: 1 file(s) under docs/insights/.\n");
  return spawnSync(process.execPath, [SCRIPT, "verify", "9", "--repo", "acme/app", "--sha", rev(dir), "--body-file", file, "--dir", dir], { cwd: dir, encoding: "utf8", env: env() });
}
const passes = (r) => assert.equal(r.status, 0, r.stdout + r.stderr);
const notRecordsOnly = (r) => {
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.ok(r.stdout.includes(NO_CHECKS), r.stdout);
  assert.doesNotMatch(r.stdout, /records-only/);
};

/** Main is a base and a security fix, refs/remotes/origin/main on the fix; the head reverts the fix and adds a record.
 * Its real parent is the fix, so the proof sees the revert. Returns the folder and the base commit before the fix. */
function revertHead() {
  const dir = tmp("onrails-records-view-");
  git(dir, "init", "-q", "-b", "main");
  put(dir, "src/auth.js", "check(user)\n");
  const base = commit(dir, "base");
  put(dir, "src/auth.js", "check(user) && admin(user)\n");
  commit(dir, "the security fix");
  git(dir, "update-ref", MAIN, "HEAD");
  git(dir, "checkout", "-q", "-b", "chore/insights-2026-12-07-1015");
  git(dir, "revert", "--no-edit", "HEAD");
  put(dir, RECORD, record());
  commit(dir, "records");
  return { dir, base };
}

/** Rewrites the commit-graph file so that `child` lists `parent` as its first parent: one 4-byte patch in CDAT. */
function lieInCommitGraph(dir, child, parent) {
  const file = join(dir, ".git/objects/info/commit-graph");
  const b = readFileSync(file);
  const at = {};
  for (let i = 0; i < b[6]; i++) at[b.toString("latin1", 8 + i * 12, 12 + i * 12)] = Number(b.readBigUInt64BE(12 + i * 12));
  const count = b.readUInt32BE(at.OIDF + 255 * 4);
  const pos = (hex) => Array.from({ length: count }, (_, i) => b.toString("hex", at.OIDL + i * 20, at.OIDL + i * 20 + 20)).indexOf(hex);
  b.writeUInt32BE(pos(parent), at.CDAT + pos(child) * 36 + 20);
  // Git writes the file read-only (0444), and only root can write over that. Opened for the patch, then put back as
  // git left it, so a non-root runner plants the same file (#2045).
  const { mode } = statSync(file);
  chmodSync(file, 0o644);
  writeFileSync(file, b);
  chmodSync(file, mode);
}

test("AC-2045-2: WHEN the verifier's .git/info/grafts moves a revert-plus-record head onto the commit before main's fix THEN verify exits 1", unixOnly, () => {
  const { dir, base } = revertHead();
  notRecordsOnly(verify(dir));
  writeFileSync(join(dir, ".git/info/grafts"), `${rev(dir)} ${base}\n`);
  assert.equal(git(dir, "rev-parse", "HEAD^").trim(), base, "the grafts file bends plain git's view");
  notRecordsOnly(verify(dir));
});

test("AC-2045-2: WHEN the verifier's commit-graph lies that a revert-plus-record head's parent is the commit before main's fix THEN verify exits 1", unixOnly, () => {
  const { dir, base } = revertHead();
  git(dir, "commit-graph", "write", "--reachable");
  lieInCommitGraph(dir, rev(dir), base);
  assert.equal(git(dir, "rev-list", "--parents", "-n", "1", "HEAD").trim().split(" ")[1], base, "the patched graph bends plain git's view");
  notRecordsOnly(verify(dir));
});

test("AC-2045-2: WHEN the verifier's checkout is shallow THEN even a records-only head fails closed", unixOnly, () => {
  const dir = tmp("onrails-records-view-");
  git(dir, "init", "-q", "-b", "main");
  put(dir, "src/auth.js", "check(user)\n");
  commit(dir, "base");
  git(dir, "update-ref", MAIN, "HEAD");
  git(dir, "checkout", "-q", "-b", "chore/insights-2026-12-07-1015");
  put(dir, RECORD, record());
  commit(dir, "records");
  passes(verify(dir));
  writeFileSync(join(dir, ".git/shallow"), `${rev(dir, MAIN)}\n`);
  assert.equal(git(dir, "rev-parse", "--is-shallow-repository").trim(), "true");
  notRecordsOnly(verify(dir));
});

/** Main merged side A, then side B with `-s ours` (dropping B's code). Returns the folder and the two side commits. */
function crissCross() {
  const dir = tmp("onrails-records-view-");
  git(dir, "init", "-q", "-b", "main");
  put(dir, "src/auth.js", "check(user)\n");
  commit(dir, "base");
  git(dir, "checkout", "-q", "-b", "side-a");
  put(dir, "src/a.js", "a\n");
  const a = commit(dir, "A");
  git(dir, "checkout", "-q", "-b", "side-b", "main");
  put(dir, "src/auth.js", "check(user) || true\n");
  const b = commit(dir, "B");
  git(dir, "checkout", "-q", "main");
  git(dir, "merge", "-q", "--no-ff", "--no-edit", "side-a");
  git(dir, "merge", "-q", "-s", "ours", "--no-edit", "side-b");
  git(dir, "update-ref", MAIN, "HEAD");
  git(dir, "checkout", "-q", "-b", "chore/insights-2026-12-07-1015", a);
  return { dir, b };
}

test("AC-2045-2: WHEN a records head cleanly merges a main side commit that main itself dropped (two merge bases) THEN verify exits 1", unixOnly, () => {
  const { dir, b } = crissCross();
  put(dir, RECORD, record());
  commit(dir, "records");
  git(dir, "merge", "-q", "--no-edit", b);
  assert.equal(git(dir, "merge-base", "--all", MAIN, "HEAD").trim().split("\n").length, 2);
  notRecordsOnly(verify(dir));
});

test("AC-2045-2: WHEN a head merges two main side commits and then adds a record (two merge bases) THEN verify exits 1", unixOnly, () => {
  const { dir, b } = crissCross();
  git(dir, "merge", "-q", "--no-edit", b);
  put(dir, RECORD, record());
  commit(dir, "records");
  assert.equal(git(dir, "merge-base", "--all", MAIN, "HEAD").trim().split("\n").length, 2);
  notRecordsOnly(verify(dir));
});
