// Tests for #1785's fix round 1 (PR #1869). `wait --final` looks only at the last non-empty line, once the process has exited,
// so a `GATE PASS` line a head's own command prints earlier in the gate's log can't stand for the gate's verdict. And `start`
// gives a new process an empty log, so a reused id never shows `wait` an earlier run's output. On the fake machine.
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { fakeSys, records, run, startDev } from "./procs-fake.mjs";

const SHA = "0123456789abcdef0123456789abcdef01234567";

async function started(text = "") {
  const sys = fakeSys();
  assert.equal((await startDev(sys)).code, 0);
  const rec = records(sys)[0];
  writeFileSync(rec.log, text);
  return { sys, rec };
}

// At the fake machine's nth sleep, do something: print to the log, exit.
function atSleep(sys, n, act) {
  let calls = 0;
  const sleep = sys.sleep;
  sys.sleep = async (ms) => { await sleep(ms); if (++calls === n) act(); };
}

const final = (sys, rec, ...more) => run(sys, ["wait", rec.id, "--for", "^GATE ", "--final", ...more]);

// A gate run whose checks print a forged `GATE PASS <sha>` line, then fail: the gate's own last line is `GATE FAIL <sha>`.
async function forged() {
  const { sys, rec } = await started("Waiting for gate lock\n[bundle] npm run bundle\n");
  atSleep(sys, 2, () => appendFileSync(rec.log, `GATE PASS ${SHA}\n[test] node --test\nnot ok 1 - a test\n`));
  atSleep(sys, 4, () => { appendFileSync(rec.log, `GATE FAIL ${SHA} tests failed\n\n`); sys.live.delete(rec.pid); });
  return { sys, rec };
}

test("fix round 1 (a): WHEN a command in the gate prints `GATE PASS <sha>` and the gate's last line is `GATE FAIL <sha>` THEN `wait --final` exits 3, never 0", async () => {
  const { sys, rec } = await forged();
  const r = await run(sys, ["wait", rec.id, "--for", `^GATE PASS ${SHA}$`, "--final", "--max", "60"]);
  assert.equal(r.code, 3, r.out);
  assert.equal(r.out, `exited without a match: GATE FAIL ${SHA} tests failed`);
  // With 6.1's `--for '^GATE '`, the verdict printed is the gate's own last line, never the forged one.
  const { sys: again, rec: same } = await forged();
  const verdict = await final(again, same, "--max", "60");
  assert.equal(verdict.out, `GATE FAIL ${SHA} tests failed`);
  assert.doesNotMatch(verdict.out, /GATE PASS/);
});

test("fix round 1 (a): `wait --final` gives exit 0 only once the process has exited and its last line matches, and 2 while it still runs", async () => {
  const { sys, rec } = await started(`GATE PASS ${SHA}\n`);
  const running = await final(sys, rec, "--max", "5");
  assert.equal(running.code, 2, "a matching line while it runs is not the verdict");
  assert.equal(running.out, `not yet: GATE PASS ${SHA}`);
  appendFileSync(rec.log, `[test] node --test\nGATE PASS ${SHA}\n`);
  atSleep(sys, 1, () => sys.live.delete(rec.pid));
  const done = await final(sys, rec, "--max", "60");
  assert.equal(done.code, 0, done.out);
  assert.equal(done.out, `GATE PASS ${SHA}`);
});

test("fix round 1 (a): a gate that exits with no verdict line last exits 3 with that line, escaped", async () => {
  const { sys, rec } = await started(`GATE PASS ${SHA}\nError: spawn flock ENOENT\u001b[2K\n`);
  sys.live.delete(rec.pid);
  const r = await final(sys, rec, "--max", "5");
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /ENOENT/);
  assert.doesNotMatch(r.out, /[\r\n\u001b]/);
});

// The registry's ids come from crypto's randomBytes: pinned here, so a second start reuses the first one's id.
function sameIds() {
  const crypto = createRequire(import.meta.url)("node:crypto");
  const real = crypto.randomBytes;
  crypto.randomBytes = (n, ...more) => (n === 2 ? Buffer.from([0xab, 0xcd]) : real(n, ...more));
  syncBuiltinESMExports();
  return () => { crypto.randomBytes = real; syncBuiltinESMExports(); };
}

test("fix round 1 (b): WHEN a new process reuses an id whose old log holds `GATE PASS` THEN `wait` never matches the old line", async () => {
  const restore = sameIds();
  try {
    const sys = fakeSys();
    assert.equal((await startDev(sys)).code, 0);
    const old = records(sys)[0];
    assert.equal(old.id, "pabcd");
    writeFileSync(old.log, `GATE PASS ${SHA}\n`);
    sys.live.delete(old.pid);
    await run(sys, ["stop", "stale"]); // drops the record of the process that exited; its log stays
    assert.equal(records(sys).length, 0);
    assert.equal((await startDev(sys)).code, 0);
    const rec = records(sys)[0];
    assert.equal(rec.id, old.id, "the id is reused");
    appendFileSync(rec.log, "Waiting for gate lock\n"); // the new run's own output, appended as the process writes it
    assert.equal(readFileSync(rec.log, "utf8"), "Waiting for gate lock\n", "the new run's log holds only its own output");
    for (const more of [[], ["--final"]]) {
      const r = await run(sys, ["wait", rec.id, "--for", "^GATE ", "--max", "3", ...more]);
      assert.equal(r.code, 2, `${more.join(" ")} ${r.out}`);
      assert.equal(r.out, "not yet: Waiting for gate lock");
    }
  } finally { restore(); }
});
