// #2934 slice 3 (#2861): scripts/lean/verify-bundle.mjs verifies a committed plugin bundle against its exact revision,
// with no generation first. The fixture is a shared clone of this checkout's HEAD, made sync- and bundle-clean as its
// base, then one commit per fault. Every run must leave the checkout exactly as it found it. Nothing here pushes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = fileURLToPath(new URL("../../scripts/lean/verify-bundle.mjs", import.meta.url));
const GIT = "/usr/bin/git";
const OPTIONS = { timeout: 300_000 };
const SKILL = "skills/stack-tanstack-start/references/change-it-safely.md";
const COPY = `plugin/cli/kit/files/core/.agents/${SKILL}`;
const NAMES = ["sync-skills --check", "bundle:check", "versions:check", "readme:check"];

const env = () => safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });
const GIT_ID = ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgSign=false", "-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid"];
function git(dir, ...args) {
  const r = spawnSync(GIT, [...GIT_ID, ...args], { cwd: dir, encoding: "utf8", env: env(), maxBuffer: 64 * 1024 * 1024 });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}
function verify(repo, ...args) {
  const r = spawnSync(process.execPath, [SCRIPT, "--json", "--repo", repo, ...args], { encoding: "utf8", env: env(), maxBuffer: 16 * 1024 * 1024, timeout: 280_000 });
  return { code: r.status, report: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr };
}
function commit(dir, message) {
  git(dir, "add", "--all");
  // --allow-empty: the base needs its own commit even when HEAD is already sync- and bundle-clean.
  git(dir, "commit", "--quiet", "--allow-empty", "-m", message);
  return git(dir, "rev-parse", "HEAD");
}
function node(dir, ...args) {
  const r = spawnSync(process.execPath, args, { cwd: dir, encoding: "utf8", env: env(), maxBuffer: 64 * 1024 * 1024 });
  assert.equal(r.status, 0, r.stderr);
}
/** HEAD and the full status, to prove a run never writes the checkout. */
const state = (dir) => [git(dir, "rev-parse", "HEAD"), git(dir, "status", "--porcelain=v1", "--untracked-files=all")];

let shared;
/** One sync- and bundle-clean base commit, built once in a shared clone of HEAD. */
function base() {
  if (shared) return shared;
  const dir = tmp("onrails-verify-src-");
  git(dir, "clone", "--quiet", "--shared", "--no-checkout", REPO, "src");
  const src = join(dir, "src");
  git(src, "checkout", "--quiet", "-B", "aimain", git(REPO, "rev-parse", "HEAD"));
  node(src, "scripts/sync-skills.mjs");
  node(src, "cli/scripts/bundle.mjs");
  shared = { src, sha: commit(src, "bundle-clean base") };
  return shared;
}
/** A fresh branch at the base, checked out in the shared clone. */
function branch(name) {
  const { src, sha } = base();
  git(src, "checkout", "--quiet", "-B", name, sha);
  return src;
}
const byName = (report) => Object.fromEntries(report.commands.map((c) => [c.name, c]));

function verified(src, sha) {
  const before = state(src);
  const { code, report } = verify(src, sha);
  assert.equal(code, 0, JSON.stringify(report?.failures));
  assert.equal(report.ok, true);
  assert.deepEqual(report.failures, []);
  assert.equal(report.sha, sha);
  assert.equal(report.requested, sha);
  assert.equal(report.tree, git(src, "rev-parse", "HEAD^{tree}"));
  assert.equal(report.repository, git(src, "remote", "get-url", "origin"));
  assert.match(report.manifest, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(report.commands.map((c) => c.name), NAMES);
  for (const c of report.commands) {
    assert.equal(c.status, "passed");
    assert.equal(c.exit, 0);
    assert.ok(Date.parse(c.startedAt) <= Date.parse(c.finishedAt));
  }
  assert.equal(report.checkout.unchanged, true);
  assert.deepEqual(state(src), before, "the checkout stays untouched");
  return report;
}
function unsuccessful(src, requested, cause) {
  const before = state(src);
  const { code, report } = verify(src, requested);
  assert.equal(code, 1);
  assert.equal(report.ok, false);
  assert.ok(report.failures.some((f) => f.cause === cause), `expected ${cause}, got ${JSON.stringify(report.failures)}`);
  assert.equal(report.checkout.unchanged, true);
  assert.deepEqual(state(src), before, "the checkout stays untouched");
  return report;
}

test("AC-2861-5: each committed-bundle fault is unsuccessful and leaves the checkout unchanged; a clean repaired control verifies", OPTIONS, async (t) => {
  await t.test("clean control: the bundle-clean base verifies, with branch, SHA, tree, manifest and every exit recorded", () => {
    const src = branch("control");
    const report = verified(src, git(src, "rev-parse", "HEAD"));
    assert.equal(report.branch, "control");
  });

  await t.test("missing committed copy", () => {
    const src = branch("missing");
    git(src, "rm", "--quiet", COPY);
    const report = unsuccessful(src, commit(src, "drop one copy"), "check-failed");
    assert.equal(byName(report)["bundle:check"].status, "failed");
    assert.match(byName(report)["bundle:check"].detail, /change-it-safely\.md/);
  });

  await t.test("stale hash: a source changed in both trees, the bundle not regenerated", () => {
    const src = branch("stale");
    for (const tree of [".agents", ".claude"]) appendFileSync(join(src, tree, SKILL), "\nStale bundle marker.\n");
    const report = unsuccessful(src, commit(src, "source without bundle"), "check-failed");
    assert.equal(byName(report)["sync-skills --check"].status, "passed");
    assert.equal(byName(report)["bundle:check"].status, "failed");
    assert.match(byName(report)["bundle:check"].detail, /kit\/manifest\.json/);
  });

  await t.test("clean repaired control: the stale commit, regenerated and committed, verifies at its own SHA", () => {
    const src = branch("repaired");
    for (const tree of [".agents", ".claude"]) appendFileSync(join(src, tree, SKILL), "\nStale bundle marker.\n");
    const stale = commit(src, "source without bundle");
    node(src, "cli/scripts/bundle.mjs");
    const repaired = commit(src, "regenerate the bundle");
    verified(src, repaired);
    // The repaired head's proof is not the stale head's: asking for the stale SHA is refused, nothing runs.
    const report = unsuccessful(src, stale, "sha-mismatch");
    assert.ok(report.commands.every((c) => c.status === "not-run" && c.exit === null));
  });

  await t.test("extra file in the committed bundle", () => {
    const src = branch("extra");
    writeFileSync(join(src, "plugin/cli/extra.txt"), "not made by the bundle\n");
    const report = unsuccessful(src, commit(src, "extra bundle file"), "check-failed");
    assert.match(byName(report)["bundle:check"].detail, /not made by the bundle: plugin\/cli\/extra\.txt/);
  });

  await t.test("sync fails: a source edited without its mirror", () => {
    const src = branch("sync-broken");
    appendFileSync(join(src, ".agents", SKILL), "\nSource only.\n");
    const report = unsuccessful(src, commit(src, "source without mirror"), "check-failed");
    assert.equal(byName(report)["sync-skills --check"].status, "failed");
    assert.notEqual(byName(report)["sync-skills --check"].exit, 0);
    // A failed check doesn't stop the others: each still records its own exit.
    assert.ok(report.commands.every((c) => c.status !== "not-run" && c.finishedAt));
  });

  await t.test("a command is skipped: its script is missing from the commit", () => {
    const src = branch("skipped");
    git(src, "rm", "--quiet", "cli/scripts/versions.mjs");
    const report = unsuccessful(src, commit(src, "drop the versions check"), "check-skipped");
    assert.equal(byName(report)["versions:check"].status, "skipped");
    assert.equal(byName(report)["versions:check"].exit, null);
  });

  await t.test("the requested SHA differs from the checkout: no check runs for another head", () => {
    const { sha } = base();
    const src = branch("moved");
    appendFileSync(join(src, "NOTICE"), "\n");
    commit(src, "one more commit");
    const report = unsuccessful(src, sha, "sha-mismatch");
    assert.ok(report.commands.every((c) => c.status === "not-run"));
  });

  await t.test("an uncommitted change in the checkout is not the commit", () => {
    const src = branch("dirty");
    writeFileSync(join(src, "plugin/cli/untracked.txt"), "x\n");
    const report = unsuccessful(src, git(src, "rev-parse", "HEAD"), "dirty-checkout");
    assert.match(report.failures.find((f) => f.cause === "dirty-checkout").detail, /untracked\.txt/);
    git(src, "clean", "--quiet", "-f", "--", "plugin/cli/untracked.txt");
  });
});

test("a short SHA, a stray flag or no SHA exits 2 with the usage", () => {
  const { src, sha } = base();
  git(src, "checkout", "--quiet", "aimain");
  assert.equal(verify(src, sha.slice(0, 12)).code, 2);
  assert.equal(verify(src, "--bogus", sha).code, 2);
  assert.equal(verify(src).code, 2);
});
