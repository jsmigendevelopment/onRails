// #284: AC-182-2's mount test runs on the CI runner against a real bind mount, not only where it can make its own.
// These pin the workflow step that makes the mount, that the test reads the variable it exports, and that a mount that is
// missing or wrong fails the test instead of skipping it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmp } from "./helpers.mjs";
import { BIND_ENV, bindMount, repoInMount } from "./preflight-bind.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const text = (path) => readFileSync(join(ROOT, path), "utf8");

/** The text of one job in check-skills.yml: from its two-space key to the next job or the end of the file. */
function job(name) {
  const file = text(".github/workflows/check-skills.yml");
  const start = file.search(new RegExp(`^  ${name}:$`, "m"));
  assert.ok(start >= 0, `check-skills.yml has no ${name} job`);
  const rest = file.slice(start + 1);
  const next = rest.search(/^ {2}[a-z][\w-]*:$/m);
  return next < 0 ? rest : rest.slice(0, next);
}

test("AC-284-1: WHEN the pull-request check runs THEN its check job bind-mounts a folder with sudo and exports it before the test step", () => {
  const check = job("check");
  const mount = check.indexOf('sudo mount --bind "$base/src" "$base/mnt"');
  const exported = check.indexOf('echo "ONRAILS_TEST_BIND_MOUNT=$base" >> "$GITHUB_ENV"');
  const tests = check.indexOf("- run: npm run bundle && npm test");
  assert.ok(mount > 0, "no sudo mount --bind step");
  assert.ok(exported > mount, "the folder is exported after it is mounted");
  assert.ok(tests > exported, "the mount is made before the test step");
  assert.match(check, /base="\$RUNNER_TEMP\/onrails-bind"/, "the folders are in the runner's temp folder");
  // The check's trigger is unchanged, its permissions are exactly read-only contents (#817), it has no secrets, and the mount is not made in the plugin job.
  const file = text(".github/workflows/check-skills.yml");
  assert.match(file, /^on:\n {2}push:\n {4}branches: \[main\]\n {2}pull_request:\npermissions:\n {2}contents: read\njobs:/m, "the trigger is as it was, then exactly the least-privilege block");
  assert.doesNotMatch(file, /secrets\.|id-token/);
  assert.doesNotMatch(job("plugin"), /mount/);
});

test("AC-284-1: WHEN the preflight path tests are read THEN AC-182-2's mount test reads the variable the step exports and does not skip when it is set", () => {
  assert.equal(BIND_ENV, "ONRAILS_TEST_BIND_MOUNT");
  assert.match(text(".github/workflows/check-skills.yml"), new RegExp(`echo "${BIND_ENV}=`), "the step exports the variable the test reads");
  const source = text("cli/test/preflight-path.test.mjs");
  assert.match(source, /\{ skip: process\.env\[BIND_ENV\] \? false : skipMount \}/, "set: never skips");
  assert.match(source, /const bound = bindMount\(\);/, "set: it checks the mount, which fails the test when it is wrong");
  assert.match(source, /repoInMount\(bound, /, "set: the repo is the mount's source folder");
  assert.match(source, /unshare/, "unset: the namespace route is kept");
  assert.match(source, /: skipMount \}/, "unset: its own skip is kept");
});

test("AC-284-1: WHEN the variable is not set THEN bindMount returns null, and the test falls back to its own mount or its skip", () => {
  assert.equal(bindMount(""), null);
});

test("AC-284-1: WHEN the variable is set but the mount is missing or wrong THEN bindMount throws, so the test fails and never skips", { skip: process.platform !== "linux" && "a bind mount needs Linux" }, () => {
  const base = tmp("onrails-bind-");
  assert.throws(() => bindMount(base), /is not a folder/, "no src and mnt at all");
  mkdirSync(join(base, "src"));
  mkdirSync(join(base, "mnt"));
  assert.throws(() => bindMount(base), /is not a mount point/, "two plain folders, nothing mounted");
  const link = tmp("onrails-bind-");
  mkdirSync(join(link, "src"));
  symlinkSync(join(link, "src"), join(link, "mnt"));
  assert.throws(() => bindMount(link), /is not a mount point/, "a symlink to src is not a mount");
  writeFileSync(join(base, "file"), "x");
  assert.throws(() => bindMount(join(base, "file")), /is not a folder/, "a base that is a file");
});

test("AC-284-1: WHEN the variable is set to the runner's mount THEN bindMount returns its src and mnt", () => {
  const base = process.env[BIND_ENV];
  // Unset (a person's machine): nothing to check. Set (the runner): the mount the step made is the one it finds.
  assert.deepEqual(bindMount(), base ? { src: join(base, "src"), mnt: join(base, "mnt") } : null);
});

test("AC-284-1: WHEN a test makes the mount's source folder its repo THEN it holds the repo, and is empty again (not removed) when that test ends", async (t) => {
  const src = tmp("onrails-bind-src-"), repo = tmp("onrails-bind-repo-");
  mkdirSync(join(repo, ".git"));
  writeFileSync(join(repo, "package.json"), "{}");
  writeFileSync(join(src, "left-over"), "x");
  await t.test("the test that uses it", (inner) => {
    assert.equal(repoInMount({ src }, repo, inner), src);
    assert.deepEqual(readdirSync(src).sort(), [".git", "package.json"], "what an earlier run left is gone, the repo is in");
  });
  assert.ok(existsSync(src), "the source folder stays: it is what is mounted");
  assert.deepEqual(readdirSync(src), []);
});
