// #3097 slice 1: scripts/lean/handoff-pairs.mjs ranks consecutive skill changes (from -> to) within one session by
// bytes read, each change priced at the destination's entry bytes. Sessions never chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";
import { handoffPairs, pairsOf } from "../../scripts/lean/handoff-pairs.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/handoff-pairs.mjs", import.meta.url));
const read = (file) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: file } }] } });
const bash = (command) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });
const skill = (name) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: name } }] } });
const entry = (name) => read(`/home/x/secret-app/.agents/skills/${name}/SKILL.md`);
const reference = (name) => read(`/home/x/secret-app/.agents/skills/${name}/references/testing.md`);

// 1000 UTF-8 bytes, with two-byte characters so a character count would be wrong.
const BUILD_1000 = `${"é".repeat(100)}${"x".repeat(800)}`;

function fixture(sessions) {
  const dir = tmp("onrails-handoff-pairs-");
  for (const [name, body] of [["build", BUILD_1000], ["qa", "q".repeat(300)], ["ask", "a".repeat(50)]]) {
    mkdirSync(join(dir, "skills", name), { recursive: true });
    writeFileSync(join(dir, "skills", name, "SKILL.md"), body);
  }
  mkdirSync(join(dir, "sessions"));
  for (const [name, lines] of Object.entries(sessions)) writeFileSync(join(dir, "sessions", `${name}.jsonl`), `${lines.join("\n")}\n`);
  return dir;
}

const run = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
const report = (dir) => {
  const res = run(["--json", "--skills", join(dir, "skills"), join(dir, "sessions")]);
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(res.stdout);
};
const pair = (from, to, changes, entryBytes) => ({ from, to, changes, entryBytes, bytes: changes * entryBytes });

test("AC-12-1: build, qa, build in one session and qa opening another: two within-session changes at the destination entry, none across sessions", () => {
  // Session "a" ends on build and session "b" opens with qa: chaining them would add a third build -> qa change.
  // A reference read and a Skill call between entry reads are neither changes nor bytes.
  const dir = fixture({ a: [entry("build"), reference("build"), skill("qa"), entry("qa"), entry("build")], b: [entry("qa")] });
  const json = report(dir);
  assert.equal(json.status, "measured");
  assert.deepEqual(json.pairs, [pair("qa", "build", 1, 1000), pair("build", "qa", 1, 300)]);
  assert.deepEqual(json.total, { changes: 2, bytes: 1300 });
  assert.deepEqual([json.sessions, json.measuredSessions, json.changeSessions, json.entryReads, json.repeats], [2, 2, 1, 4, 0]);
  assert.deepEqual(json.unpriced, { changes: 0 });

  const res = run(["--skills", join(dir, "skills"), join(dir, "sessions")]);
  assert.equal(res.status, 0, res.stderr);
  assert.ok(res.stdout.includes("| 1 | qa → build | 1 | 1000 | 1000 |"), res.stdout);
  assert.ok(res.stdout.includes("| 2 | build → qa | 1 | 300 | 300 |"), res.stdout);
  assert.ok(res.stdout.includes("| total | - | 2 | - | 1300 |"), res.stdout);
  for (const text of ["secret-app", "home", "SKILL.md", "testing", dir, "a.jsonl"]) assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
});

test("contrast: repeats are not changes, and ties rank by changes then names", () => {
  // Session one: build, build (repeat), ask, qa, ask. Session two: qa, build, qa (a shell read counts as an entry read).
  const dir = fixture({
    one: [entry("build"), entry("build"), entry("ask"), entry("qa"), entry("ask")],
    two: [entry("qa"), bash("cat .agents/skills/build/SKILL.md"), entry("qa")],
  });
  const json = report(dir);
  assert.deepEqual(json.pairs, [
    pair("qa", "build", 1, 1000),
    pair("ask", "qa", 1, 300),
    pair("build", "qa", 1, 300),
    pair("build", "ask", 1, 50),
    pair("qa", "ask", 1, 50),
  ]);
  assert.deepEqual(json.total, { changes: 5, bytes: 1700 });
  assert.deepEqual([json.sessions, json.measuredSessions, json.changeSessions, json.entryReads, json.repeats], [2, 2, 2, 8, 1]);
});

test("a pair seen more often ranks above one with the same bytes", () => {
  const out = handoffPairs([["build", "qa", "build"], ["ask", "build"]], { build: 1000, qa: 300, ask: 50 });
  // qa -> build 1000 B; ask -> build 1000 B; build -> qa 300 B. Same bytes: names break the tie.
  assert.deepEqual(out.pairs.map((p) => `${p.from}>${p.to}:${p.bytes}`), ["ask>build:1000", "qa>build:1000", "build>qa:300"]);
  const twice = handoffPairs([["qa", "ask", "qa"], ["ask", "build"]], { build: 1000, qa: 600, ask: 50 });
  assert.deepEqual(twice.pairs.map((p) => `${p.from}>${p.to}:${p.changes}`), ["ask>build:1", "ask>qa:1", "qa>ask:1"]);
  const tied = handoffPairs([["qa", "build"], ["ask", "qa", "ask", "qa"]], { build: 1000, qa: 500, ask: 50 });
  assert.deepEqual(tied.pairs.map((p) => `${p.from}>${p.to}:${p.changes}:${p.bytes}`), ["ask>qa:2:1000", "qa>build:1:1000", "qa>ask:1:50"]);
});

test("pairsOf keeps changes in order and drops immediate repeats", () => {
  assert.deepEqual(pairsOf(["build", "qa", "build"]), [["build", "qa"], ["qa", "build"]]);
  assert.deepEqual(pairsOf(["build", "build", "qa", "qa"]), [["build", "qa"]]);
  assert.deepEqual(pairsOf(["qa"]), []);
  assert.deepEqual(pairsOf([]), []);
});

test("a change to or from a skill outside the kit is counted unpriced, never named or sized", () => {
  const out = handoffPairs([["build", "private-skill", "qa", "build"]], { build: 1000, qa: 300 });
  assert.deepEqual(out.pairs, [pair("qa", "build", 1, 1000)]);
  assert.deepEqual(out.unpriced, { changes: 2 });
  assert.deepEqual(out.total, { changes: 1, bytes: 1000 });
  assert.ok(!JSON.stringify(out).includes("private-skill"));
});

test("empty input is unmeasured, not a zero-cost success", () => {
  const out = handoffPairs([], { build: 1000 });
  assert.equal(out.status, "unmeasured");
  assert.deepEqual(out.pairs, []);
  assert.deepEqual(out.total, { changes: 0, bytes: 0 });

  const dir = fixture({ one: [skill("build"), reference("build")], two: [] });
  const res = run(["--json", "--skills", join(dir, "skills"), join(dir, "sessions")]);
  assert.equal(res.status, 1, res.stderr);
  const json = JSON.parse(res.stdout);
  assert.equal(json.status, "unmeasured");
  assert.deepEqual([json.sessions, json.measuredSessions, json.entryReads], [2, 0, 0]);
  const text = run(["--skills", join(dir, "skills"), join(dir, "sessions")]);
  assert.equal(text.status, 1);
  assert.ok(text.stdout.includes("Unmeasured"), text.stdout);
});

test("bad arguments and a missing log path fail without echoing the path", () => {
  assert.equal(run([]).status, 2);
  assert.equal(run(["--nope", "/x"]).status, 2);
  const res = run(["/nowhere/secret-app/log.jsonl"]);
  assert.equal(res.status, 2);
  assert.ok(!res.stderr.includes("secret-app"));
});
