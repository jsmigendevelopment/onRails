// Tests for the coordinator's sweep timer (#101, AC-6). Each case is one the reviews found by hand:
// timers that stacked, or a loop that stopped. Times are written out, not computed by the script.
import { test } from "node:test";
import assert from "node:assert/strict";
import { capture } from "./agent-identity-fakes.mjs";
import { spawnSync } from "./child.mjs";
import { chmodSync, closeSync, existsSync, openSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse, run } from "../../.agents/skills/coordinate/scripts/timer.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/coordinate/scripts/timer.mjs", import.meta.url));
const STATE = "# State\n\n- **Phase:** building pass 1\n\n## Waiting on you\n\n";

/** A state file in a temp folder, and a runner for the real script against it at a given time. */
function state(text = STATE) {
  const file = join(tmp("onrails-timer-"), "state.md");
  writeFileSync(file, text);
  const timer = (now, ...args) => {
    const r = capture(process.execPath, [SCRIPT, ...args, "--file", file, "--now", now], process.cwd(), safeEnv());
    return { code: r.status, out: (r.stdout + r.stderr).trim() };
  };
  return { timer, text: () => readFileSync(file, "utf8") };
}

/** A clean fixture main checkout with a Full stack and a timer using its default path. */
function fullCheckout(text = STATE, ignore = "*\n") {
  const dir = tmp("onrails-timer-main-");
  put(dir, "docs/state.md", text);
  put(dir, "docs/stack.md", "- **Level:** full\n");
  put(dir, ".onrails/.gitignore", ignore);
  const env = safeEnv({ GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });
  const git = (...args) => {
    const result = capture("git", args, dir, env);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  git("init", "--quiet", "--initial-branch=main");
  git("add", "--force", "docs", ".onrails/.gitignore");
  git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--quiet", "-m", "Fixture main");
  const timer = (now, ...args) => {
    const r = capture(process.execPath, [SCRIPT, ...args, "--now", now], dir, env);
    return { code: r.status, out: (r.stdout + r.stderr).trim() };
  };
  return { dir, git, timer };
}

test("AC-1094-1: WHEN /back on Full restarts a local coordinator THEN main stays clean", () => {
  const { git, timer } = fullCheckout();
  const list = join(tmp("onrails-back-sessions-"), "sessions.json");
  writeFileSync(list, "[]");
  const now = "2026-11-24T10:00:00Z";
  const back = readFileSync(new URL("../../.agents/skills/back/SKILL.md", import.meta.url), "utf8");
  const [, check] = /node \.agents\/skills\/coordinate\/scripts\/timer\.mjs (loop-status) --sessions <file>/.exec(back);
  assert.equal(git("status", "--porcelain"), "");
  // Follow the /back loop check and the same-checkout coordinator's startup commands.
  assert.deepEqual(timer(now, check, "--sessions", list), { code: 0, out: "No running loop found." });
  assert.equal(timer(now, "should-arm").code, 0);
  assert.equal(timer(now, "armed", "scheduled-task", "sweep-1000+cron_1", "10").code, 0);
  assert.equal(timer(now, "supervisor-armed", "scheduled-task", "sup-1000+cron_2").code, 0);
  assert.deepEqual(timer(now, check, "--sessions", list), { code: 0, out: "Loop running (live sweep timer)." });
  assert.equal(git("status", "--porcelain"), "");
});

test("AC-1094-1: WHEN timer state is migrated THEN local state takes over and main stays clean", () => {
  const legacy = `${STATE}Sweep timer: live · loop · sweep-1000+cron_1 · every 10 min · next 2026-11-24T10:10:00Z\n`
    + "Supervisor: live · scheduled-task · sup-1000+cron_2 · every 60 min\n";
  const { dir, git, timer } = fullCheckout(legacy, "/trust.local.json\n");
  const now = "2026-11-24T10:00:00Z";
  assert.deepEqual(timer(now, "status"), { code: 0, out: "live sweep-1000+cron_1 loop 10 2026-11-24T10:10:00Z" });
  assert.equal(git("status", "--porcelain"), "");
  // A different revision of the old file must no longer steer the timer after its first read.
  put(dir, "docs/state.md", STATE);
  assert.deepEqual(timer(now, "supervise"), { code: 1, out: "alive" });
  put(dir, "docs/state.md", legacy);
  assert.equal(timer(now, "cancelled").code, 0);
  assert.equal(timer(now, "supervisor-cancelled").code, 0);
  assert.deepEqual(timer(now, "status"), { code: 0, out: "none" });
  assert.deepEqual(timer(now, "supervise"), { code: 1, out: "stopped" });
  assert.equal(git("status", "--porcelain"), "");
});

test("AC-1094-1: migration keeps timer state local when Git's exclude is symlinked", { skip: process.platform === "win32" }, () => {
  const line = "Sweep timer: live · loop · cron_1 · every 10 min · next 2026-11-24T10:10:00Z\n";
  const legacy = STATE + line;
  const { dir, git, timer } = fullCheckout(legacy, "/trust.local.json\n");
  const exclude = join(dir, ".git/info/exclude");
  // Replace the fixture's exclude file with a symlink to its tracked state.
  const statePath = join(dir, "docs/state.md");
  unlinkSync(exclude);
  symlinkSync(statePath, exclude);

  assert.deepEqual(timer("2026-11-24T10:00:00Z", "status"), { code: 0, out: "live cron_1 loop 10 2026-11-24T10:10:00Z" });
  assert.equal(readFileSync(statePath, "utf8"), legacy);
  assert.equal(git("status", "--porcelain", "--untracked-files=no"), "");
  assert.equal(readFileSync(join(dir, ".onrails/timer.md"), "utf8"), line);
});

test("AC-1094-1: status reports a legacy live timer when .onrails is read-only and retries migration", {
  skip: process.platform === "win32" || process.getuid?.() === 0,
}, () => {
  const line = "Sweep timer: live · loop · cron_1 · every 10 min · next 2026-11-24T10:10:00Z\n";
  const { dir, git, timer } = fullCheckout(STATE + line);
  const folder = join(dir, ".onrails");
  const local = join(folder, "timer.md");
  const now = "2026-11-24T10:00:00Z";
  const live = { code: 0, out: "live cron_1 loop 10 2026-11-24T10:10:00Z" };
  chmodSync(folder, 0o555);
  try {
    assert.deepEqual(timer(now, "status"), live);
    assert.equal(existsSync(local), false);
  } finally {
    chmodSync(folder, 0o755);
  }
  assert.deepEqual(timer(now, "status"), live);
  assert.equal(readFileSync(local, "utf8"), line);
  assert.equal(git("status", "--porcelain"), "");
});

test("AC-6: no timer: status none, should-arm yes; armed writes the line and keeps the rest", () => {
  const s = state();
  assert.deepEqual(s.timer("2026-11-24T10:00:00Z", "status"), { code: 0, out: "none" });
  assert.equal(s.timer("2026-11-24T10:00:00Z", "should-arm").code, 0);
  assert.equal(s.timer("2026-11-24T10:00:00Z", "armed", "send_later", "trig_a", "10").code, 0);
  assert.equal(s.text(), "# State\n\nSweep timer: live · send_later · trig_a · every 10 min · next 2026-11-24T10:10:00Z\n\n- **Phase:** building pass 1\n\n## Waiting on you\n\n");
  assert.deepEqual(s.timer("2026-11-24T10:01:00Z", "status"), { code: 0, out: "live trig_a send_later 10 2026-11-24T10:10:00Z" });
});

test("AC-6: an event sweep while a firing is queued arms nothing", () => {
  const s = state();
  s.timer("2026-11-24T10:00:00Z", "armed", "send_later", "trig_a", "10");
  // A builder finishes at 10:04; the coordinator opens and asks.
  assert.equal(s.timer("2026-11-24T10:04:00Z", "should-arm").code, 1);
});

test("AC-1094-3: WHEN the session list has a running coordinator THEN the loop check reports it without a timer", () => {
  const s = state();
  const list = join(tmp("onrails-loop-sessions-"), "sessions.json");
  const now = "2026-11-24T10:00:00Z";
  writeFileSync(list, JSON.stringify([
    { role: "builder", status: "running" },
    { role: "coordinator", status: "running" },
  ]));
  assert.deepEqual(s.timer(now, "loop-status", "--sessions", list), { code: 0, out: "Loop running (coordinator session)." });
  assert.equal(s.text(), STATE);
  writeFileSync(list, JSON.stringify([{ role: "coordinator", status: "stopped" }]));
  assert.equal(s.timer(now, "loop-status", "--sessions", list).out, "No running loop found.");
  assert.match(s.timer(now, "loop-status").out, /Loop status unknown/);
  s.timer(now, "armed", "loop", "cron_1", "10");
  assert.equal(s.timer(now, "loop-status").out, "Loop running (live sweep timer).");
});

test("AC-1094-3: a partial session list can confirm a running coordinator but cannot rule one out", () => {
  const s = state();
  const list = join(tmp("onrails-loop-partial-"), "sessions.json");
  const now = "2026-11-24T10:00:00Z";
  writeFileSync(list, JSON.stringify([{ role: "coordinator", status: "running" }, { role: "builder" }]));
  assert.deepEqual(s.timer(now, "loop-status", "--sessions", list), { code: 0, out: "Loop running (coordinator session)." });
  writeFileSync(list, JSON.stringify([{ role: "coordinator", status: "stopped" }, { role: "builder" }]));
  assert.deepEqual(s.timer(now, "loop-status", "--sessions", list), { code: 0, out: "Loop status unknown (session list unavailable, no live sweep timer)." });
});

test("AC-1094-3: loop status treats an oversized session list as unknown", () => {
  const list = join(tmp("onrails-loop-large-"), "sessions.json");
  writeFileSync(list, `${" ".repeat(1024 * 1024)}[]`);
  assert.match(state().timer("2026-11-24T10:00:00Z", "loop-status", "--sessions", list).out, /Loop status unknown/);
});

test("AC-1094-3: loop status reports unknown promptly for a FIFO with no writer", { skip: process.platform === "win32" }, () => {
  const dir = tmp("onrails-loop-fifo-");
  const list = join(dir, "sessions");
  const file = join(dir, "state.md");
  writeFileSync(file, STATE);
  const env = safeEnv();
  const fifo = capture("mkfifo", [list], dir, env);
  assert.equal(fifo.status, 0, fifo.stderr);
  const output = join(dir, "output");
  const fd = openSync(output, "w");
  try {
    const result = spawnSync(process.execPath, [SCRIPT, "loop-status", "--file", file, "--sessions", list], {
      env, stdio: ["ignore", fd, fd], timeout: 3000,
    });
    assert.ifError(result.error);
    const text = readFileSync(output, "utf8");
    assert.equal(result.status, 0, text);
    assert.match(text, /Loop status unknown/);
  } finally {
    closeSync(fd);
  }
});

test("AC-6: a standalone build opening coordinate: arms only when no timer is live", () => {
  const live = state();
  live.timer("2026-11-24T10:00:00Z", "armed", "loop", "cron_1", "10");
  assert.equal(live.timer("2026-11-24T10:30:00Z", "should-arm").code, 1, "20 minutes past due is late, not dead");
  assert.equal(state().timer("2026-11-24T10:30:00Z", "should-arm").code, 0);
});

test("AC-6: a late firing isn't dead: it re-arms once, and Start doesn't arm a second", () => {
  const s = state();
  s.timer("2026-11-24T10:00:00Z", "armed", "send_later", "trig_a", "10");
  // The firing waited behind a long turn: 25 minutes late, under 3 x 10.
  assert.equal(s.timer("2026-11-24T10:35:00Z", "should-arm").code, 1);
  assert.equal(s.timer("2026-11-24T10:35:00Z", "fired", "trig_a").code, 0);
  assert.equal(s.timer("2026-11-24T10:36:00Z", "armed", "send_later", "trig_b", "10").code, 0);
  assert.equal(s.timer("2026-11-24T10:36:00Z", "should-arm").code, 1);
});

test("AC-6: a timer past due by more than 3 x its interval is dead", () => {
  const s = state();
  s.timer("2026-11-24T10:00:00Z", "armed", "send_later", "trig_a", "10");
  assert.equal(s.timer("2026-11-24T10:40:00Z", "should-arm").code, 1, "30 minutes past due: still live");
  assert.equal(s.timer("2026-11-24T10:41:00Z", "should-arm").code, 0, "31 minutes past due: dead");
});

test("AC-6: a duplicate or stale firing re-arms nothing", () => {
  const s = state();
  s.timer("2026-11-24T10:00:00Z", "armed", "send_later", "trig_a", "10");
  assert.equal(s.timer("2026-11-24T10:10:00Z", "fired", "trig_a").code, 0);
  s.timer("2026-11-24T10:11:00Z", "armed", "send_later", "trig_b", "10");
  assert.equal(s.timer("2026-11-24T10:12:00Z", "fired", "trig_a").code, 1, "trig_a fired twice");
  assert.equal(s.timer("2026-11-24T10:12:00Z", "status").out, "live trig_b send_later 10 2026-11-24T10:21:00Z");
});

test("AC-6: the firing message carries the tag; the line keeps the tool's id for cancelling", () => {
  const s = state();
  s.timer("2026-11-24T10:00:00Z", "armed", "send_later", "sweep-1000+trig_abc", "10");
  assert.equal(s.timer("2026-11-24T10:10:00Z", "fired", "sweep-1000").code, 0);
  assert.equal(s.timer("2026-11-24T10:10:00Z", "fired", "sweep-0950").code, 1);
  assert.equal(s.timer("2026-11-24T10:10:00Z", "status").out, "live sweep-1000+trig_abc send_later 10 2026-11-24T10:20:00Z");
});

test("AC-6: a repeating timer's firing moves next on and keeps its id", () => {
  const s = state();
  s.timer("2026-11-24T10:00:00Z", "armed", "loop", "cron_1", "10");
  assert.equal(s.timer("2026-11-24T10:10:00Z", "fired", "cron_1").code, 0);
  assert.equal(s.timer("2026-11-24T10:10:00Z", "status").out, "live cron_1 loop 10 2026-11-24T10:20:00Z");
});

test("AC-6: switching to 30 inside a one-shot's own firing: one new timer, at 30", () => {
  const s = state();
  s.timer("2026-11-24T10:00:00Z", "armed", "send_later", "trig_a", "10");
  assert.equal(s.timer("2026-11-24T10:10:00Z", "fired", "trig_a").code, 0);
  assert.deepEqual(s.timer("2026-11-24T10:10:00Z", "interval", "30"), { code: 0, out: "changed" });
  assert.equal(s.timer("2026-11-24T10:10:00Z", "status").out.split(" ")[3], "30");
  s.timer("2026-11-24T10:11:00Z", "armed", "send_later", "trig_b", "30");
  assert.equal(s.timer("2026-11-24T10:11:00Z", "status").out, "live trig_b send_later 30 2026-11-24T10:41:00Z");
  assert.equal(s.timer("2026-11-24T10:12:00Z", "should-arm").code, 1);
});

test("AC-6: staying under 20% across sweeps: the second switch is the same, so nothing is re-created", () => {
  const s = state();
  s.timer("2026-11-24T10:00:00Z", "armed", "loop", "cron_1", "10");
  assert.equal(s.timer("2026-11-24T10:10:00Z", "interval", "30").out, "changed");
  assert.equal(s.timer("2026-11-24T10:40:00Z", "interval", "30").out, "same");
  assert.equal(s.timer("2026-11-24T11:10:00Z", "interval", "10").out, "changed");
});

test("AC-6: cancelled writes none, and a firing after it re-arms nothing", () => {
  const s = state();
  s.timer("2026-11-24T10:00:00Z", "armed", "send_later", "trig_a", "10");
  assert.equal(s.timer("2026-11-24T10:05:00Z", "cancelled").code, 0);
  assert.match(s.text(), /^# State\n\nSweep timer: none\n\n- \*\*Phase/);
  assert.equal(s.timer("2026-11-24T10:10:00Z", "fired", "trig_a").code, 1);
  assert.equal(s.timer("2026-11-24T10:10:00Z", "should-arm").code, 0);
});

test("AC-6: bad usage exits 2 and changes nothing", () => {
  const s = state();
  for (const args of [[], ["nope"], ["armed", "send_later"], ["armed", "send_later", "a b", "10"], ["armed", "loop", "x", "0"], ["interval", "15"], ["fired"]]) {
    assert.equal(s.timer("2026-11-24T10:00:00Z", ...args).code, 2, args.join(" "));
  }
  assert.equal(s.text(), STATE);
});

test("AC-6: parse reads the line inside a list item, and run leaves other lines alone", () => {
  assert.deepEqual(parse("- **Sweep timer:** live · wake-up · w1 · every 10 min · next 2026-11-24T10:10:00Z\n"),
    { kind: "wake-up", id: "w1", interval: 10, next: "2026-11-24T10:10:00Z" });
  const r = run(["cancelled"], "# State\n\n- Sweep timer: live · loop · c · every 10 min · next 2026-11-24T10:10:00Z\n- Phase: x\n", Date.parse("2026-11-24T10:00:00Z"));
  assert.equal(r.text, "# State\n\nSweep timer: none\n- Phase: x\n");
});

test("AC-6: a missing line goes under a ## Loop heading if there is one; replacing keeps the blank line above", () => {
  const loop = state("# State\n\n## Loop\n\n- Phase: x\n\n## Waiting on you\n\n- one\n");
  loop.timer("2026-11-24T10:00:00Z", "armed", "loop", "t+c", "10");
  assert.equal(loop.text(), "# State\n\n## Loop\n\nSweep timer: live · loop · t+c · every 10 min · next 2026-11-24T10:10:00Z\n\n- Phase: x\n\n## Waiting on you\n\n- one\n");
  const below = state("# State\n\n## Waiting on you\n\nSweep timer: none\n");
  below.timer("2026-11-24T10:00:00Z", "armed", "loop", "t+c", "10");
  assert.match(below.text(), /## Waiting on you\n\nSweep timer: live/);
});

test("AC-6: status says dead past 3 x the interval, and dead-id gives the tool id to cancel before re-arming", () => {
  const s = state();
  s.timer("2026-11-24T10:00:00Z", "armed", "loop", "sweep-1000+cron_1", "10");
  assert.equal(s.timer("2026-11-24T10:40:00Z", "status").out, "live sweep-1000+cron_1 loop 10 2026-11-24T10:10:00Z");
  assert.equal(s.timer("2026-11-24T10:40:00Z", "dead-id").code, 1, "still live: nothing to cancel");
  assert.equal(s.timer("2026-11-24T10:45:00Z", "status").out, "dead sweep-1000+cron_1 loop 10 2026-11-24T10:10:00Z");
  assert.deepEqual(s.timer("2026-11-24T10:45:00Z", "dead-id"), { code: 0, out: "cron_1" });
  assert.equal(state().timer("2026-11-24T10:45:00Z", "dead-id").code, 1, "no timer: nothing to cancel");
});

test("AC-6: a stale firing from a repeating timer says to cancel it; a stale one-shot just stops", () => {
  const s = state();
  s.timer("2026-11-24T10:45:00Z", "armed", "loop", "sweep-1045+cron_2", "10");
  assert.deepEqual(s.timer("2026-11-24T10:50:00Z", "fired", "sweep-1000", "loop"), { code: 1, out: "stale-cancel sweep-1000" });
  assert.deepEqual(s.timer("2026-11-24T10:50:00Z", "fired", "sweep-1000", "scheduled-task"), { code: 1, out: "stale-cancel sweep-1000" });
  assert.match(s.timer("2026-11-24T10:50:00Z", "fired", "sweep-0900", "send_later").out, /^stale: /);
  assert.equal(s.timer("2026-11-24T10:55:00Z", "fired", "sweep-1045", "loop").code, 0);
});

test("AC-6: the foreground loop calls fired each sweep, so it never looks dead to another start", () => {
  const s = state();
  s.timer("2026-11-24T11:10:00Z", "armed", "foreground", "sweep-1110", "10");
  for (const at of ["2026-11-24T11:20:00Z", "2026-11-24T11:30:00Z", "2026-11-24T11:40:00Z", "2026-11-24T11:50:00Z"]) {
    assert.equal(s.timer(at, "fired", "sweep-1110", "foreground").code, 0, at);
  }
  assert.equal(s.timer("2026-11-24T11:51:00Z", "should-arm").code, 1);
  assert.equal(s.timer("2026-11-24T13:00:00Z", "dead-id").code, 1, "a dead foreground loop has nothing to cancel");
});
