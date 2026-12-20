// #3012 slice 2: scripts/lean/reach-pair.mjs compares the share of sessions using each skill across two saved
// session-reach results. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REACH = fileURLToPath(new URL("../../scripts/lean/session-reach.mjs", import.meta.url));
const SCRIPT = fileURLToPath(new URL("../../scripts/lean/reach-pair.mjs", import.meta.url));
const read = (skill) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: `/kit/.agents/skills/${skill}/SKILL.md` } }] } });
const quiet = JSON.stringify({ type: "user", message: { role: "user", content: "hello" } });
const node = (args) => spawnSync(process.execPath, args, { encoding: "utf8", env: safeEnv() });

/** Runs the real session-reach.mjs over one day's synthetic transcripts (one file per session) and saves its --json. */
function saved(dir, day, skills, sessions) {
  for (const s of skills) put(dir, `${day}/skills/${s}/SKILL.md`, s);
  mkdirSync(join(dir, day, "logs"), { recursive: true });
  sessions.forEach((used, i) => put(dir, `${day}/logs/s${i}.jsonl`, `${(used.length ? used.map(read) : [quiet]).join("\n")}\n`));
  const out = node([REACH, "--json", "--skills", join(dir, day, "skills"), join(dir, day, "logs")]);
  assert.equal(out.status, 0, out.stderr);
  put(dir, `${day}.json`, out.stdout);
  return { path: join(dir, `${day}.json`), report: JSON.parse(out.stdout) };
}

// build: reaches 3 sessions on both days, out of 4 then 6, so its share falls. ask: reach rises 2 -> 3 but its share
// stays 50%. qa: in both kits, never used, so a measured zero. retro: only in the first day's kit.
function example() {
  const dir = tmp("onrails-lean-reach-pair-");
  const first = saved(dir, "day1", ["ask", "build", "qa", "retro"], [
    ["build", "ask"], ["build", "ask"], ["build", "retro"], [],
  ]);
  const second = saved(dir, "day2", ["ask", "build", "qa"], [
    ["build", "ask"], ["build"], ["build", "ask"], ["ask"], [], [],
  ]);
  return { dir, first, second };
}

/** A day whose transcript folder is empty: session-reach observes 0 sessions. */
function emptyDay(dir) {
  return saved(dir, "day0", ["ask", "build", "qa"], []);
}

const pair = (first, second, ...flags) => node([SCRIPT, "--json", ...flags, first, second]);

test("AC-12191102-1: the same reach out of different totals, a steady share, a measured zero and an absent skill give exact values", () => {
  const { first, second } = example();
  const out = pair(first.path, second.path);
  assert.equal(out.status, 0, out.stderr);
  const result = JSON.parse(out.stdout);
  assert.deepEqual(result.sessions, { first: 4, second: 6 });
  const by = Object.fromEntries(result.skills.map((s) => [s.skill, s]));
  assert.deepEqual(Object.keys(by), ["ask", "build", "qa", "retro"]);
  assert.deepEqual(by.build, {
    skill: "build", first: { reached: 3, of: 4, share: 75 }, second: { reached: 3, of: 6, share: 50 },
    change: { reached: 0, share: -25 }, reading: "smaller share", missing: [],
  });
  assert.deepEqual(by.ask, {
    skill: "ask", first: { reached: 2, of: 4, share: 50 }, second: { reached: 3, of: 6, share: 50 },
    change: { reached: 1, share: 0 }, reading: "same share", missing: [],
  });
  assert.deepEqual(by.qa, {
    skill: "qa", first: { reached: 0, of: 4, share: 0 }, second: { reached: 0, of: 6, share: 0 },
    change: { reached: 0, share: 0 }, reading: "same share", missing: [],
  });
  assert.deepEqual(by.retro, {
    skill: "retro", first: { reached: 1, of: 4, share: 25 }, second: null,
    change: null, reading: "missing evidence", missing: ["retro is not in the second day's report"],
  });
});

test("AC-12191102-1: each day matches the existing session-reach measurement for the same skill", () => {
  const { first, second } = example();
  const result = JSON.parse(pair(first.path, second.path).stdout);
  for (const s of result.skills) {
    for (const [side, saved] of [["first", first.report], ["second", second.report]]) {
      const row = saved.skills[s.skill];
      assert.deepEqual(s[side], row ? { reached: row.sessions, of: saved.sessions, share: Math.round((row.sessions / saved.sessions) * 1000) / 10 } : null, `${s.skill} ${side}`);
    }
  }
  assert.ok(!result.skills.some((s) => s.skill === "(other)"));
});

test("AC-12191102-1: the worked example's report line", () => {
  const { first, second } = example();
  const out = node([SCRIPT, "--skill", "build", first.path, second.path]);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^build: 3\/4 \(75%\) -> 3\/6 \(50%\): -25 points, reached 3 -> 3 \(0\)$/m);
  assert.match(out.stdout, /first day \(4 sessions\) and second day \(6\)/);
});

test("AC-12191102-1: an empty sample is unmeasured, not a share of zero", () => {
  const { dir, second } = example();
  const empty = emptyDay(dir);
  assert.equal(empty.report.sessions, 0);
  const result = JSON.parse(pair(empty.path, second.path).stdout);
  assert.deepEqual(result.sessions, { first: 0, second: 6 });
  for (const s of result.skills) {
    assert.equal(s.first, null, s.skill);
    assert.equal(s.change, null, s.skill);
    assert.equal(s.reading, "missing evidence", s.skill);
    assert.ok(s.missing.includes("the first day observed no sessions"), s.skill);
  }
  const text = node([SCRIPT, "--skill", "build", empty.path, second.path]).stdout;
  assert.match(text, /^build: unmeasured -> 3\/6 \(50%\): missing evidence: the first day observed no sessions$/m);
});

test("AC-12191102-2: a skill absent from the first day is missing evidence, not a rise from zero", () => {
  const { first, second } = example();
  const result = JSON.parse(pair(second.path, first.path, "--skill", "retro").stdout);
  assert.deepEqual(result.skills, [{
    skill: "retro", first: null, second: { reached: 1, of: 4, share: 25 },
    change: null, reading: "missing evidence", missing: ["retro is not in the first day's report"],
  }]);
  const both = JSON.parse(pair(first.path, second.path, "--skill", "nope").stdout);
  assert.deepEqual(both.skills[0].missing, ["nope is not in the first day's report", "nope is not in the second day's report"]);
});

test("AC-12191102-2: a missing input file, report or count names the side and exits 2", () => {
  const { dir, first, second } = example();
  const gone = node([SCRIPT, first.path, join(dir, "absent.json")]);
  assert.equal(gone.status, 2);
  assert.match(gone.stderr, /^reach-pair: second: input file not found$/m);
  assert.equal(gone.stdout, "");

  put(dir, "no-sessions.json", JSON.stringify({ skills: { build: { sessions: 1, invocations: 0, loads: 1 } } }));
  const noTotal = node([SCRIPT, join(dir, "no-sessions.json"), second.path]);
  assert.equal(noTotal.status, 2);
  assert.match(noTotal.stderr, /first\.sessions: expected a whole number of sessions/);

  put(dir, "no-count.json", JSON.stringify({ sessions: 2, skills: { build: { invocations: 0, loads: 1 } } }));
  const noCount = node([SCRIPT, first.path, join(dir, "no-count.json")]);
  assert.equal(noCount.status, 2);
  assert.match(noCount.stderr, /second\.skills\.build\.sessions: expected a whole number/);

  put(dir, "too-many.json", JSON.stringify({ sessions: 2, skills: { build: { sessions: 3, invocations: 0, loads: 3 } } }));
  const tooMany = node([SCRIPT, join(dir, "too-many.json"), second.path]);
  assert.equal(tooMany.status, 2);
  assert.match(tooMany.stderr, /first\.skills\.build: reached 3 of 2 sessions/);

  put(dir, "not-reach.json", "[]");
  assert.match(node([SCRIPT, join(dir, "not-reach.json"), second.path]).stderr, /first: expected session-reach --json output/);
  assert.equal(node([SCRIPT, first.path]).status, 2);
});
