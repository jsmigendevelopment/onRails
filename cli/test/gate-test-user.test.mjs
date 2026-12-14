// #2055: a root gate runs its test step as `nobody`, or as root with every capability dropped, so a test that passes
// only as root fails it, as on a non-root runner. The fake-user tests pass the gate a uid, a passwd file and a fake
// setpriv, so they run as any user; the real-root tests need root and skip elsewhere.
import assert from "node:assert/strict";
import { chmodSync, copyFileSync, linkSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { reaches } from "../../.agents/skills/coordinate/scripts/gate-process.mjs";
import { LINUX, fail, fixture, pass, run } from "./kit-gate-fixture.mjs";

const ROOT = process.getuid?.() === 0;
const REAL_ROOT = { ...LINUX, skip: LINUX.skip || (!ROOT && "needs root") };
const NOBODY = { uid: 65534, gid: 65534 };

// Passes when the fake setpriv didn't wrap it, which marks what it wraps with umask 077 in place of the gate's 022:
// the stand-in for a test that passes only as root.
const FAKE_ROOT_ONLY = `import assert from "node:assert/strict"; import { test } from "node:test";
test("root only", () => assert.equal(process.umask(0o022), 0o022));`;

// Writes over a file it made read-only, as #2046's test wrote over git's commit-graph: only root's override allows it.
// The file goes in the gate's private home for the step, which the gate removes.
const REAL_ROOT_ONLY = `import { chmodSync, writeFileSync } from "node:fs"; import { homedir } from "node:os";
import { join } from "node:path"; import { test } from "node:test";
test("root only", () => {
  const file = join(homedir(), "commit-graph");
  writeFileSync(file, "a"); chmodSync(file, 0o444); writeFileSync(file, "b");
});`;

/** The fixture, with its runner's run.mjs passing `user` to main and a fake setpriv that marks what it wraps. */
function withUser(files, user) {
  const f = fixture({ files });
  const setpriv = join(f.root, "fake-setpriv");
  writeFileSync(setpriv, '#!/bin/sh\nwhile [ "$#" -gt 0 ] && [ "$1" != "--" ]; do shift; done\nshift\numask 077\nexec "$@"\n');
  chmodSync(setpriv, 0o755);
  const passwd = join(f.root, "passwd");
  writeFileSync(passwd, "root:x:0:0:root:/root:/bin/sh\n");
  const options = { passwd, setpriv, ...user };
  writeFileSync(join(f.root, "runner/run.mjs"), `import { main } from "./scripts/gate.mjs";
process.exitCode = await main(process.argv.slice(2), { lockDirectory: ${JSON.stringify(f.lock)}, quiet: { list: async () => [] }, user: ${JSON.stringify(options)} });`);
  return f;
}

/**
 * Lets `nobody` search the fixture's folders down to its run folder, and puts a node it can run first on the gate's
 * PATH (this run's node sits in a private folder), or returns why it can't.
 */
function openToNobody(f) {
  for (const dir of [f.root, f.parent]) chmodSync(dir, 0o711);
  const bin = join(f.root, "node-bin");
  mkdirSync(bin);
  try {
    linkSync(process.execPath, join(bin, "node"));
  } catch (error) {
    if (error.code !== "EXDEV") throw error;
    copyFileSync(process.execPath, join(bin, "node"));
  }
  f.env.PATH = `${bin}${delimiter}${f.env.PATH}`;
  return reaches(f.parent, NOBODY, 1) ? "" : "nobody can't reach the fixture's temp folder";
}

test("AC-2055-1: WHEN the gate runs as root on a head where a test passes only as root THEN the gate's result is a fail, naming that test", LINUX, () => {
  const f = withUser({ "cli/test/root-only.test.mjs": FAKE_ROOT_ONLY }, { uid: 0 });
  const result = run(f);
  fail(f, result, /cli\/test\/root-only\.test\.mjs > root only/);
  assert.match(result.stderr, /Tests run as root with every capability dropped \(no nobody user\)/);
});

test("AC-2055-1: WHEN a real root gate can't lend nobody the run THEN it drops every capability and the read-only write fails", REAL_ROOT, () => {
  const f = fixture({ files: { "cli/test/root-only.test.mjs": REAL_ROOT_ONLY } });
  const result = run(f);
  fail(f, result, /cli\/test\/root-only\.test\.mjs > root only/);
  assert.match(result.stderr, /Tests run as root with every capability dropped \(nobody can't reach the run folder\)/);
});

test("AC-2055-1: WHEN a real root gate can lend nobody the run THEN the tests run as nobody and the read-only write fails", REAL_ROOT, (t) => {
  const f = fixture({ files: { "cli/test/root-only.test.mjs": REAL_ROOT_ONLY } });
  const why = openToNobody(f);
  if (why) return t.skip(why);
  const result = run(f);
  fail(f, result, /cli\/test\/root-only\.test\.mjs > root only/);
  assert.match(result.stderr, /Tests run as nobody \(uid 65534\)/);
});

test("AC-2055-1: WHEN the tests run as nobody THEN they can't read /root or the source checkout, and a clean head still passes", REAL_ROOT, (t) => {
  const isolated = `import assert from "node:assert/strict"; import { readdirSync } from "node:fs"; import { resolve } from "node:path";
import { test } from "node:test";
test("isolated", () => {
  assert.notEqual(process.getuid(), 0);
  for (const dir of ["/root", resolve("../../../../../source")]) assert.throws(() => readdirSync(dir), { code: "EACCES" });
});`;
  const f = fixture({ files: { "cli/test/isolated.test.mjs": isolated } });
  const why = openToNobody(f);
  if (why) return t.skip(why);
  const result = run(f);
  pass(f, result);
  assert.match(result.stderr, /Tests run as nobody \(uid 65534\)/);
  assert.match(result.stderr, /ok \d+ - isolated/);
});

test("#2055 threat 2: WHEN a test run as nobody swaps the evals TAP file for a link to a root-only file THEN the gate fails and never logs it", REAL_ROOT, (t) => {
  const swap = `import { readFileSync, rmSync, symlinkSync } from "node:fs"; import { resolve } from "node:path"; import { test } from "node:test";
test("swap", () => {
  const args = readFileSync("/proc/" + process.ppid + "/cmdline", "utf8").split("\\0");
  const tap = args.find((arg) => /^--test-reporter-destination=.*\\.tap$/.test(arg)).split("=")[1];
  rmSync(tap); symlinkSync(resolve("../../../../secret.txt"), tap);
});`;
  const f = fixture({ files: { "evals/test/swap.test.mjs": swap } });
  writeFileSync(join(f.root, "secret.txt"), "ROOT-ONLY-SECRET\n", { mode: 0o600 });
  const why = openToNobody(f);
  if (why) return t.skip(why);
  const result = run(f);
  fail(f, result, /evals gave incomplete results/);
  assert.match(result.stderr, /\[evals\] TAP file not a regular file: its output was lost/);
  assert.doesNotMatch(result.stderr, /ROOT-ONLY-SECRET/);
});

test("AC-2055-2: WHEN the gate runs as root where no non-root user is available THEN its result says the tests ran as root, and a Checks: line built from it says so", LINUX, () => {
  const f = withUser({ "cli/test/root-only.test.mjs": FAKE_ROOT_ONLY }, { uid: 0, setpriv: "/nonexistent/setpriv" });
  const result = run(f);
  assert.equal(result.stdout, `Tests ran as root (no nobody user; setpriv can't drop capabilities)\nGATE PASS ${f.sha}\n`, result.stderr);
  assert.equal(result.status, 0, result.stderr);
  const skill = readFileSync(fileURLToPath(new URL("../../.agents/skills/coordinate/SKILL.md", import.meta.url)), "utf8");
  assert.match(skill, /prints `Tests ran as root \(<why>\)` before its verdict: copy that line into the `Checks:` comment/);
});

test("AC-2055-3: WHEN the gate runs as a non-root user THEN it behaves as today", LINUX, () => {
  const f = withUser({ "cli/test/root-only.test.mjs": FAKE_ROOT_ONLY }, { uid: 1000 });
  const result = run(f);
  pass(f, result);
  assert.doesNotMatch(result.stderr, /Tests run as/);
});
