// Tests for #1785: `procs.mjs wait <id> --for <regex> [--max <s>]` blocks until a registered process prints a line that
// matches, and `procs.mjs quiet --minutes <n> [--max <s>]` blocks until the gate's quiet rule has held for n minutes, its
// streak kept in the registry's folder across calls. Both run on the fake machine: its clock moves only when they sleep.
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { main as askMain } from "../../.agents/skills/ask/scripts/procs.mjs";
import { registryPath } from "../src/procs-store.mjs";
import { logger, safePath, tmp, unixOnly } from "./helpers.mjs";
import { MIN, SCRIPT, fakeSys, records, repoFile, run, stamp, startDev } from "./procs-fake.mjs";
import { coordinateText } from "./coordinate-text.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const REL = ".agents/skills/ask/scripts/procs.mjs";

// A process started through the registry on the fake machine, with its log holding text.
async function started(text = "") {
  const sys = fakeSys();
  assert.equal((await startDev(sys)).code, 0);
  const rec = records(sys)[0];
  writeFileSync(rec.log, text);
  return { sys, rec };
}

// At the fake machine's nth sleep, do something: print to the log, exit, remove the log.
function atSleep(sys, n, act) {
  let calls = 0;
  const sleep = sys.sleep;
  sys.sleep = async (ms) => { await sleep(ms); if (++calls === n) act(); };
}

// Rewrites the record in the registry file in place, so its inode mark stays and only the field changes.
function editRecord(sys, change) {
  const file = registryPath(sys, sys.cwd);
  const data = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...data, procs: data.procs.map((r) => ({ ...r, ...change })) }));
  stamp(file);
}

const wait = (sys, rec, ...more) => run(sys, ["wait", rec.id, "--for", "^GATE ", ...more]);

test("AC-1785-1: WHEN the process prints a line that matches THEN `wait` prints it and exits 0", async () => {
  const { sys, rec } = await started("Waiting for gate lock\n");
  atSleep(sys, 3, () => appendFileSync(rec.log, "[bundle] npm run bundle\nGATE PASS 0123abc\nafter\n"));
  const r = await wait(sys, rec, "--max", "60");
  assert.equal(r.code, 0, r.out);
  assert.equal(r.out, "GATE PASS 0123abc");
});

test("AC-1785-2: WHEN `--max` passes with no match THEN `wait` exits 2 and prints `not yet:` with the last line", async () => {
  const { sys, rec } = await started("Waiting for gate lock\nAcquired gate lock\n");
  const before = sys.now();
  const r = await wait(sys, rec, "--max", "5");
  assert.equal(r.code, 2, r.out);
  assert.equal(r.out, "not yet: Acquired gate lock");
  assert.equal(sys.now() - before, 5000, "it waits exactly --max seconds on the clock");
});

test("AC-1785-3: WHEN the process exits without a match THEN `wait` exits 3", async () => {
  const { sys, rec } = await started("Waiting for gate lock\n");
  atSleep(sys, 2, () => { appendFileSync(rec.log, "Error: no flock\n"); sys.live.delete(rec.pid); });
  const r = await wait(sys, rec, "--max", "60");
  assert.equal(r.code, 3, r.out);
  assert.match(r.out, /Error: no flock/);
});

test("a match printed just before the process exits still counts, even with no final newline", async () => {
  const { sys, rec } = await started("Waiting for gate lock\n");
  atSleep(sys, 2, () => { appendFileSync(rec.log, "GATE FAIL 0123abc tests failed"); sys.live.delete(rec.pid); });
  const r = await wait(sys, rec, "--max", "60");
  assert.equal(r.code, 0, r.out);
  assert.equal(r.out, "GATE FAIL 0123abc tests failed");
});

test("threat 2: an invalid --for exits 2 before the registry is read, and a pattern that backtracks without end can't outlast --max", async () => {
  const { sys, rec } = await started(`${"a".repeat(40)}!\n`);
  const bad = await run(sys, ["wait", "pffff", "--for", "(", "--max", "5"]);
  assert.equal(bad.code, 2);
  assert.match(bad.out, /--for/);
  assert.doesNotMatch(bad.out, /No record/, "the pattern is checked first");
  const began = Date.now();
  const slow = await run(sys, ["wait", rec.id, "--for", "^(a+)+$", "--max", "1"]);
  assert.equal(slow.code, 2, slow.out);
  assert.match(slow.out, /^not yet:/);
  assert.ok(Date.now() - began < 20_000, "the match was cut off at --max");
});

test("threat 3: wait reads only the log the registry names for the id: an unknown id, a `../` path and a symlinked log exit 2", unixOnly, async () => {
  const { sys, rec } = await started("GATE PASS 1\n");
  assert.equal((await wait(sys, rec, "--max", "1")).code, 0, "its own log, as the registry names it, is read");
  for (const id of ["p9999", "../procs", "--yes"]) assert.equal((await run(sys, ["wait", id, "--for", "x", "--max", "1"])).code, 2, id);
  const secret = join(tmp("procs-secret-"), "secret.log");
  writeFileSync(secret, "GATE PASS forged\n");
  editRecord(sys, { log: `${dirname(rec.log)}/${relative(dirname(rec.log), secret)}` }); // kept as written, its ../ and all
  const outside = await wait(sys, rec, "--max", "1");
  assert.equal(outside.code, 2, outside.out);
  assert.doesNotMatch(outside.out, /forged/);
  editRecord(sys, { log: rec.log });
  rmSync(rec.log);
  symlinkSync(secret, rec.log);
  const linked = await wait(sys, rec, "--max", "1");
  assert.equal(linked.code, 2, linked.out);
  assert.doesNotMatch(linked.out, /forged/);
});

test("threat 4: exit 0 only on a matching line: a deleted log, a log deleted mid-wait and a log that is a folder each exit 2", async () => {
  const gone = await started("GATE PASS 1\n");
  assert.equal((await wait(gone.sys, gone.rec, "--max", "5")).code, 0, "the same log, still there, matches");
  rmSync(gone.rec.log);
  assert.equal((await wait(gone.sys, gone.rec, "--max", "5")).code, 2);
  const mid = await started("x\n");
  atSleep(mid.sys, 1, () => rmSync(mid.rec.log));
  assert.equal((await wait(mid.sys, mid.rec, "--max", "5")).code, 2);
  const folder = await started();
  rmSync(folder.rec.log);
  mkdirSync(folder.rec.log);
  assert.equal((await wait(folder.sys, folder.rec, "--max", "5")).code, 2);
});

test("threat 6: the printed line has its control characters escaped: a CR, a VT or an escape sequence can't fake another line", async () => {
  for (const line of ["GATE PASS 1\rGATE FAIL 1 forged", "GATE PASS 1\vGATE FAIL 1", "GATE PASS 1\u001b[2K\u001b[1GGATE FAIL 1"]) {
    const { sys, rec } = await started(`${line}\n`);
    const r = await wait(sys, rec, "--max", "1");
    assert.equal(r.code, 0, r.out);
    assert.doesNotMatch(r.out, /[\r\n\v\u001b]/, JSON.stringify(r.out));
    assert.match(r.out, /\\r|\\u000b|\\u001b/);
  }
});

// A process table with one harmless shell in it: no loop job. busy adds another agent's claude process.
const calm = async () => [{ pid: 4242, ppid: 1, args: "bash" }];
const busy = async () => [{ pid: 4242, ppid: 1, args: "bash" }, { pid: 4343, ppid: 1, args: "claude --print" }];
// quiet runs from the ask skill's copy, the one that has the gate's rule beside it.
async function quiet(sys, rows, ...more) {
  const log = logger();
  const code = await askMain(["quiet", ...more], { sys, log, rows });
  return { code, out: log.text() };
}

test("AC-1785-4: WHEN `quiet` is called twice with a quiet machine THEN the second call continues the first call's streak", async () => {
  const sys = fakeSys();
  const copy = await run(sys, ["quiet", "--max", "1"], { rows: calm });
  assert.equal(copy.code, 1, "the CLI's copy has no gate beside it: a refusal, exit 1 (#1871)");
  assert.match(copy.out, /ask skill's copy/);
  const first = await quiet(sys, calm, "--minutes", "10", "--max", "300");
  assert.equal(first.code, 2, first.out);
  assert.match(first.out, /^not yet: quiet for 300 of 600 s/);
  const before = sys.now();
  const second = await quiet(sys, calm, "--minutes", "10", "--max", "540");
  assert.equal(second.code, 0, second.out);
  assert.match(second.out, /^quiet: /);
  assert.equal(sys.now() - before, 300_000, "it needed only the rest of the 10 minutes");
});

test("quiet follows the gate's rule: another agent or a test run breaks the streak, and a process list it can't read never counts as quiet", async () => {
  const sys = fakeSys();
  assert.equal((await quiet(sys, busy, "--minutes", "1", "--max", "120")).code, 2);
  const unread = await quiet(sys, async () => null, "--minutes", "1", "--max", "120");
  assert.equal(unread.code, 2);
  assert.match(unread.out, /not yet: machine not quiet: its processes can't be listed/);
  let n = 0;
  const flaky = async () => (++n === 3 ? [{ pid: 4444, ppid: 1, args: "node --test cli/test" }] : calm());
  const before = sys.now();
  assert.equal((await quiet(sys, flaky, "--minutes", "1", "--max", "300")).code, 0);
  assert.ok(sys.now() - before > 60_000, "the test run started the minute over");
});

test("threat 5: an edited streak, a stale one and another caller's each restart the count", async () => {
  // Each case on its own machine: a first call leaves 300 s of a 600 s streak, and the second could finish it in 300 s more.
  const half = async () => {
    const sys = fakeSys();
    assert.equal((await quiet(sys, calm, "--minutes", "10", "--max", "300")).code, 2);
    return sys;
  };
  const ok = await half();
  assert.equal((await quiet(ok, calm, "--minutes", "10", "--max", "300")).code, 0, "untouched, the streak continues");
  // Edited: the start moved back by hand, its proof left as it was.
  const edited = await half();
  const file = join(dirname(registryPath(edited, edited.cwd)), "logs", "quiet-streak.json");
  const data = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...data, entries: data.entries.map((e) => ({ ...e, since: e.since - 60 * MIN })) }), { mode: 0o600 });
  assert.equal((await quiet(edited, calm, "--minutes", "10", "--max", "300")).code, 2, "an edited streak starts over");
  // Stale: its last check is older than the fixed gap, a poll plus a minute (#1870).
  const stale = await half();
  stale.advance((300 + 61) * 1000);
  assert.equal((await quiet(stale, calm, "--minutes", "10", "--max", "300")).code, 2, "a stale streak starts over");
  // Another caller: another session reads this one's streak as none, and leaves it in place.
  const shared = await half();
  const other = { ...shared, env: { CLAUDE_CODE_SESSION_ID: "s-2", CLAUDE_PID: shared.env.CLAUDE_PID } };
  assert.equal((await quiet(other, calm, "--minutes", "10", "--max", "60")).code, 2, "another caller starts over");
  assert.equal((await quiet(shared, calm, "--minutes", "10", "--max", "300")).code, 0, "while this caller's own streak still counts");
});

test("bad flags: wait exits 2, quiet exits 1 (a refusal, #1871): wait without --for, a --max that isn't a positive number, quiet with --minutes 0", async () => {
  const { sys, rec } = await started("x\n");
  assert.equal((await run(sys, ["wait", rec.id, "--for", "x", "--max", "1"])).code, 0, "the same call with good flags matches");
  for (const argv of [["wait", rec.id], ["wait", rec.id, "--for", "x", "--max", "0"], ["wait", rec.id, "--for", "x", "--max", "soon"],
    ["quiet", "--minutes", "0"], ["quiet", "--max", "-1"], ["wait", rec.id, "--for", "x", "--max", "1", "--max", "2"]]) {
    assert.equal((await run(sys, argv, { rows: calm })).code, argv[0] === "quiet" ? 1 : 2, argv.join(" "));
  }
});

// The real hook, run the way Claude Code runs it: the tool call on stdin, from the folder the session is in.
function hook(command) {
  const home = tmp("procs-wait-home-");
  const env = { PATH: safePath(), HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot };
  const input = JSON.stringify({ tool_name: "Bash", cwd: ROOT, tool_input: { command } });
  return spawnSync(process.execPath, [SCRIPT, "guard"], { cwd: ROOT, env, encoding: "utf8", input, timeout: 30_000 });
}

test("AC-1785-5: WHEN the guard hook sees `procs.mjs wait` or `procs.mjs quiet` run in the foreground from the kit's own path THEN it allows them, as main does", () => {
  for (const command of [`node ${REL} wait p1a2b --for '^GATE ' --max 540`, `node ${REL} quiet --minutes 10 --max 540`, `node ${REL} quiet`,
    `node ${join(ROOT, REL)} wait p1a2b --for '^GATE '`]) {
    const r = hook(command);
    assert.equal(r.status, 0, `${command}\n${r.stderr}`);
  }
});

test("AC-1785-6: WHEN `coordinate/SKILL.md` 6.1 is read THEN it names `procs.mjs wait` and `procs.mjs quiet` in one line, and the verdict is the gate's exit code", () => {
  const lines = coordinateText().split("\n");
  const from = lines.findIndex((l) => l.startsWith("   1. **Local checks**"));
  const to = lines.findIndex((l, i) => i > from && /^ {3}2\. \*\*/.test(l));
  assert.ok(from > 0 && to > from, "step 6.1 is there");
  const named = lines.slice(from, to).filter((l) => l.includes("procs.mjs wait") && l.includes("procs.mjs quiet"));
  assert.equal(named.length, 1, "one line names both");
  assert.match(named[0], /Monitor/, "and says not to idle on a Monitor");
  // Fix round 2: a step of the head can write any line to a log, so only the gate's own exit code is a verdict.
  assert.match(named[0], /never a verdict/, "wait's exit 0 is never a verdict");
  assert.match(named[0], /--final` included/, "not even with --final");
  assert.match(named[0], /the gate's own exit code/, "the verdict is the gate's exit code");
  assert.match(named[0], /foreground run or the shell tool's own background run/, "read where the agent's shell sees it");
  assert.doesNotMatch(named[0], /--for '\^GATE '|Exit 0 prints that line|Only `GATE PASS`/, "no line read from a log stands for a pass");
  assert.ok(named[0].indexOf("procs.mjs quiet") < named[0].indexOf("exit code"), "quiet comes before the gate");
});
