// #2055: a root gate runs its test step as `nobody`, so a test that passes only as root fails it, as on a non-root
// runner. When it can't, the tests run as plain root and the verdict says so. The fake-user tests pass the gate a uid, a
// passwd file and a fake setpriv; the real-root tests need root and skip elsewhere.
import assert from "node:assert/strict";
import { chmodSync, copyFileSync, linkSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { reaches, testUser } from "../../.agents/skills/coordinate/scripts/gate-process.mjs";
import { tmp } from "./helpers.mjs";
import { LINUX, fail, fixture, pass, run } from "./kit-gate-fixture.mjs";

const ROOT = process.getuid?.() === 0;
const REAL_ROOT = { ...LINUX, skip: LINUX.skip || (!ROOT && "needs root") };
const NOBODY = { uid: 65534, gid: 65534 };
// Not root, the running user stands in for nobody: the gate lends it the checkout and takes it back, as root does
// with nobody. Root runs the real-root tests instead.
const ME = { uid: process.getuid?.(), gid: process.getgid?.() };
const AS_ME = { ...LINUX, skip: LINUX.skip || (ROOT && "root runs the real-root tests") || (ME.gid === 0 && "needs a non-root group") };
const STRANGER = { uid: 4242, gid: 4242 };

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

// The shape of the root-only cases in the procs tests: as uid 0 it gives a file to another user, else it skips. A
// non-root runner passes it; uid 0 without capabilities fails it with EPERM (#2060 code review).
const UID_BRANCH = `import { chownSync, writeFileSync } from "node:fs"; import { homedir } from "node:os";
import { join } from "node:path"; import { test } from "node:test";
test("uid branch", (t) => {
  if (process.getuid() !== 0) return t.skip("chown to another user needs root");
  const file = join(homedir(), "spare");
  writeFileSync(file, "a"); chownSync(file, 4242, 4242);
});`;

// Needs no capability, only uid 0: it writes into the gate's root-owned run folder, which no non-root runner can
// (#2060 security review).
const UID0_OWNER = `import { rmSync, writeFileSync } from "node:fs"; import { homedir } from "node:os";
import { dirname, join } from "node:path"; import { test } from "node:test";
test("uid0 owner", () => {
  const file = join(dirname(dirname(homedir())), "uid0-only");
  writeFileSync(file, "a"); rmSync(file);
});`;

/** A fixture whose gate picks the test user from the machine's own uid, passwd and setpriv. */
const realFixture = (files) => fixture({ files, user: null });

const passwdFor =(user) => `root:x:0:0:root:/root:/bin/sh\n${user ? `nobody:x:${user.uid}:${user.gid}:nobody:/:/bin/sh\n` : ""}`;

/** A fake setpriv that marks what it wraps with umask 077, and a passwd file with `user` as nobody, under `dir`. */
function fakeMachine(dir, user) {
  const setpriv = join(dir, "fake-setpriv");
  writeFileSync(setpriv, '#!/bin/sh\nwhile [ "$#" -gt 0 ] && [ "$1" != "--" ]; do shift; done\nshift\numask 077\nexec "$@"\n');
  chmodSync(setpriv, 0o755);
  const passwd = join(dir, "passwd");
  writeFileSync(passwd, passwdFor(user));
  return { passwd, setpriv };
}

/** The fixture, with its runner's run.mjs passing `user` to main, a fake setpriv and `nobody` as the fake nobody. */
function withUser(files, user, nobody) {
  const f = fixture({ files });
  const options = { ...fakeMachine(f.root, nobody), ...user };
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

const rootLine = (why) => new RegExp(`^Tests ran as root \\(${why}\\)\\n`);

test("AC-2055-1: WHEN the gate runs as root on a head where a test passes only as root THEN the gate's result is a fail, naming that test", AS_ME, () => {
  const f = withUser({ "cli/test/root-only.test.mjs": FAKE_ROOT_ONLY }, { uid: 0 }, ME);
  const result = run(f);
  fail(f, result, /cli\/test\/root-only\.test\.mjs > root only/);
  assert.match(result.stderr, new RegExp(`Tests run as nobody \\(uid ${ME.uid}\\)`));
  assert.doesNotMatch(result.stdout, /Tests ran as root/);
});

test("AC-2055-1: WHEN a real root gate can lend nobody the run THEN the tests run as nobody and the read-only write fails", REAL_ROOT, (t) => {
  const f = realFixture({ "cli/test/root-only.test.mjs": REAL_ROOT_ONLY });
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
  const f = realFixture({ "cli/test/isolated.test.mjs": isolated });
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
  const f = realFixture({ "evals/test/swap.test.mjs": swap });
  writeFileSync(join(f.root, "secret.txt"), "ROOT-ONLY-SECRET\n", { mode: 0o600 });
  const why = openToNobody(f);
  if (why) return t.skip(why);
  const result = run(f);
  fail(f, result, /evals gave incomplete results/);
  assert.match(result.stderr, /\[evals\] TAP file not a regular file: its output was lost/);
  assert.doesNotMatch(result.stderr, /ROOT-ONLY-SECRET/);
});

test("AC-2055-2: WHEN the gate runs as root where no non-root user is available THEN its result says the tests ran as root, and a Checks: line built from it says so", LINUX, () => {
  const f = withUser({ "cli/test/root-only.test.mjs": FAKE_ROOT_ONLY }, { uid: 0 });
  const result = run(f);
  assert.equal(result.stdout, `Tests ran as root (no nobody user)\nGATE PASS ${f.sha}\n`, result.stderr);
  assert.equal(result.status, 0, result.stderr);
  const skill = readFileSync(fileURLToPath(new URL("../../.agents/skills/coordinate/SKILL.md", import.meta.url)), "utf8");
  assert.match(skill, /prints `Tests ran as root \(<why>\)` before its verdict: copy any `Tests ran as root` line into the `Checks:` comment/);
});

test("#2055 threat 1: WHEN a root gate has a nobody that can't reach the run THEN stdout says the tests ran as root, naming the path, never a plain GATE PASS", LINUX, () => {
  const f = withUser({}, { uid: 0 }, STRANGER);
  const result = run(f);
  assert.match(result.stdout, rootLine(`nobody can't reach the run folder's parent [^\\n]*/runs`), result.stderr);
  assert.match(result.stdout, new RegExp(`\\nGATE PASS ${f.sha}\\n$`));
  assert.equal(result.status, 0, result.stderr);
});

test("#2055: WHEN nobody can't reach the run folder or the test reporter THEN the reason names the path that failed", AS_ME, async (t) => {
  const dir = tmp("onrails-test-user-");
  const machine = fakeMachine(dir, ME);
  const closed = join(dir, "closed"), reporter = join(dir, "gate-tests.mjs");
  mkdirSync(closed);
  writeFileSync(reporter, "");
  t.after(() => chmodSync(closed, 0o700));
  chmodSync(closed, 0o000);
  const parent = await testUser(join(closed, "run"), reporter, undefined, { uid: 0, ...machine });
  assert.deepEqual(parent, { label: `root (nobody can't reach the run folder's parent ${closed})`, wrap: [], plain: true });
  chmodSync(closed, 0o700);
  chmodSync(reporter, 0o000);
  const script = await testUser(join(closed, "run"), reporter, undefined, { uid: 0, ...machine });
  assert.deepEqual(script, { label: `root (nobody can't read the gate's test reporter ${reporter})`, wrap: [], plain: true });
});

test("#2060 regression: WHEN a real root gate can't lend nobody the run THEN a test that takes its root-only branch as uid 0 passes, as on main, and stdout says the tests ran as root", REAL_ROOT, () => {
  const f = realFixture({ "cli/test/uid-branch.test.mjs": UID_BRANCH });
  const result = run(f);
  assert.match(result.stdout, rootLine(`nobody can't reach the run folder's parent [^\\n]*/runs`), result.stderr);
  assert.match(result.stdout, new RegExp(`\\nGATE PASS ${f.sha}\\n$`), result.stderr);
  assert.match(result.stderr, /ok \d+ - uid branch/);
});

test("#2055 threat 1: WHEN a real root gate can't lend nobody the run THEN a test that needs only uid 0 is never a plain GATE PASS", REAL_ROOT, () => {
  const f = realFixture({ "cli/test/uid0-owner.test.mjs": UID0_OWNER });
  const result = run(f);
  assert.match(result.stdout, rootLine(`nobody can't reach the run folder's parent [^\\n]*/runs`), result.stderr);
  assert.notEqual(result.stdout, `GATE PASS ${f.sha}\n`);
  assert.match(result.stderr, /ok \d+ - uid0 owner/);
});

test("AC-2055-3: WHEN the gate runs as a non-root user THEN it behaves as today", LINUX, () => {
  const f = withUser({ "cli/test/root-only.test.mjs": FAKE_ROOT_ONLY }, { uid: 1000 });
  const result = run(f);
  pass(f, result);
  assert.doesNotMatch(result.stderr, /Tests run as/);
});
