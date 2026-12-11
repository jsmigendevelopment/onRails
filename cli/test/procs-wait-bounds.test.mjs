// Tests for #1870, the security review's three low findings in procs-wait.mjs: `quiet` continues a streak only across a
// fixed gap, `--max` stops at 540 for `wait` and `quiet`, `wait` prints at most 500 characters of a line, and the
// streak's files are judged by `fstat` on the opened descriptor. On the fake machine: its clock moves only when they sleep.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { main as askMain } from "../../.agents/skills/ask/scripts/procs.mjs";
import { registryPath } from "../src/procs-store.mjs";
import { logger, unixOnly } from "./helpers.mjs";
import { fakeSys, records, run, startDev } from "./procs-fake.mjs";

const SHOWN = 500; // the most of a line wait prints (#1870)

async function started(text = "") {
  const sys = fakeSys();
  assert.equal((await startDev(sys)).code, 0);
  const rec = records(sys)[0];
  writeFileSync(rec.log, text);
  return { sys, rec };
}

const wait = (sys, rec, ...more) => run(sys, ["wait", rec.id, "--for", "^GATE ", ...more]);
// A process table with one harmless shell in it: no loop job.
const calm = async () => [{ pid: 4242, ppid: 1, args: "bash" }];
// quiet runs from the ask skill's copy, the one that has the gate's rule beside it.
async function quiet(sys, ...more) {
  const log = logger();
  const code = await askMain(["quiet", ...more], { sys, log, rows: calm });
  return { code, out: log.text() };
}

// A machine where a first call has left `first` seconds of a 600 s streak, last checked as that call ended.
async function streak(first) {
  const sys = fakeSys();
  assert.equal((await quiet(sys, "--minutes", "10", "--max", String(first))).code, 2);
  return sys;
}

test("AC-1870-1: WHEN a streak entry was last checked longer ago than the fixed bound THEN `quiet` starts over, whatever `--max` is", async () => {
  const near = await streak(300);
  near.advance(60_000);
  assert.equal((await quiet(near, "--minutes", "10", "--max", "540")).code, 0, "a minute's gap still continues the streak");
  const over = await streak(300);
  over.advance(76_000);
  const late = await quiet(over, "--minutes", "10", "--max", "540");
  assert.equal(late.code, 2, late.out);
  assert.match(late.out, /^not yet: quiet for 540 of 600 s/, "the streak started over at this call");
  // The issue's case at the defaults: 15 s watched, 570 s unwatched, then a call with the default --max.
  const gap = await streak(15);
  gap.advance(570_000);
  const unwatched = await quiet(gap, "--minutes", "10");
  assert.equal(unwatched.code, 2, unwatched.out);
  assert.match(unwatched.out, /^not yet: quiet for 540 of 600 s/);
});

test("AC-1870-2: WHEN `--max` is over 540 THEN `wait` exits 2 and `quiet` exits 1 (a refusal, #1871), each with a usage message", async () => {
  const { sys, rec } = await started("GATE PASS 1\n");
  assert.equal((await wait(sys, rec, "--max", "540")).code, 0, "540 itself is allowed");
  for (const [r, code] of [[await wait(sys, rec, "--max", "541"), 2], [await wait(sys, rec, "--max", "20000"), 2],
    [await quiet(sys, "--minutes", "1", "--max", "541"), 1]]) {
    assert.equal(r.code, code, r.out);
    assert.match(r.out, /--max/);
    assert.match(r.out, /540/);
  }
});

test("AC-1870-3: WHEN the log holds a 6 MB line THEN `wait` prints at most the fixed number of characters", async () => {
  const huge = "x".repeat(6_000_000);
  const bounded = (r, prefix) => {
    assert.ok(r.out.startsWith(prefix), r.out.slice(0, 80));
    assert.ok(r.out.length - prefix.length <= SHOWN, `printed ${r.out.length} characters`);
  };
  const open = await started(`Waiting for gate lock\n${huge}`);
  const r = await wait(open.sys, open.rec, "--max", "2");
  assert.equal(r.code, 2);
  bounded(r, "not yet: ");
  const matched = await started(`GATE ${"y".repeat(3_000_000)}\n`);
  const hit = await wait(matched.sys, matched.rec, "--max", "2");
  assert.equal(hit.code, 0);
  bounded(hit, "");
  const ended = await started(`${huge}\n`);
  ended.sys.live.delete(ended.rec.pid);
  const final = await wait(ended.sys, ended.rec, "--final", "--max", "2");
  assert.equal(final.code, 3);
  bounded(final, "exited without a match: ");
});

test("a line longer than wait keeps, read in parts, is never matched: its middle wasn't kept", async () => {
  const { sys, rec } = await started(`GATE ${"z".repeat(5_000_000)}\n`);
  const r = await wait(sys, rec, "--max", "3");
  assert.equal(r.code, 2, r.out.slice(0, 80));
  assert.ok(r.out.length - "not yet: ".length <= SHOWN, `printed ${r.out.length} characters`);
});

// Makes the fake machine's lstat say something else about one file than the file it opens holds: a swap after the open.
function lieAbout(sys, file, change) {
  const real = sys.lstat;
  sys.lstat = (path) => {
    const s = real(path);
    return path === file ? Object.assign(s, change(s)) : s;
  };
}

const streakFile = (sys) => join(dirname(registryPath(sys, sys.cwd)), "logs", "quiet-streak.json");

test("AC-1870-4: WHEN the logs file is checked THEN owner and mode come from `fstat` on the opened descriptor", unixOnly, async () => {
  const open = await streak(300);
  chmodSync(streakFile(open), 0o644);
  lieAbout(open, streakFile(open), (s) => ({ mode: (s.mode & ~0o777) | 0o600 }));
  assert.equal((await quiet(open, "--minutes", "10", "--max", "300")).code, 2, "the opened file is readable by others: the streak starts over");
  const mine = await streak(300);
  lieAbout(mine, streakFile(mine), (s) => ({ uid: s.uid + 1 }));
  assert.equal((await quiet(mine, "--minutes", "10", "--max", "300")).code, 0, "the opened file is this user's: the streak continues");
});
