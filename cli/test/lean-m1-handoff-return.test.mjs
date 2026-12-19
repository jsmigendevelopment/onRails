// #3097 slice 2: scripts/lean/handoff-return.mjs prices a return to a skill read earlier in the same session (another
// skill read in between) apart from first reads and immediate repeats, each at the destination's entry bytes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";
import { classify, handoffReturn } from "../../scripts/lean/handoff-return.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/handoff-return.mjs", import.meta.url));
const read = (file) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: file } }] } });
const bash = (command) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });
const skill = (name) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: name } }] } });
const entry = (name) => read(`/home/x/secret-app/.agents/skills/${name}/SKILL.md`);
const reference = (name) => read(`/home/x/secret-app/.agents/skills/${name}/references/testing.md`);

// 1000 UTF-8 bytes, with two-byte characters so a character count would be wrong.
const BUILD_1000 = `${"é".repeat(100)}${"x".repeat(800)}`;

function fixture(sessions) {
  const dir = tmp("onrails-handoff-return-");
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
const row = (entryBytes, first, immediate, returns) => ({
  entryBytes, first, immediate, returns, firstBytes: first * entryBytes, immediateBytes: immediate * entryBytes, returnBytes: returns * entryBytes,
});

test("AC-12-2: build, build, qa, build in one session: only the final build read is a return, the immediate repeat is separate", () => {
  // Reference reads and a Skill call between entry reads are neither skill changes nor bytes.
  const dir = fixture({ one: [entry("build"), skill("build"), reference("build"), entry("build"), entry("qa"), reference("qa"), entry("build")] });
  const json = report(dir);
  assert.equal(json.status, "measured");
  assert.deepEqual(json.skills, { build: row(1000, 1, 1, 1), qa: row(300, 1, 0, 0) });
  assert.deepEqual(json.total, { first: 2, immediate: 1, returns: 1, firstBytes: 1300, immediateBytes: 1000, returnBytes: 1000 });
  assert.deepEqual([json.sessions, json.measuredSessions, json.returnSessions, json.entryReads], [1, 1, 1, 4]);
  assert.deepEqual(json.unpriced, { first: 0, immediate: 0, returns: 0 });

  const res = run(["--skills", join(dir, "skills"), join(dir, "sessions")]);
  assert.equal(res.status, 0, res.stderr);
  assert.ok(res.stdout.includes("| build | 1000 | 1 | 1 | 1 | 1000 | 1000 | 1000 |"), res.stdout);
  assert.ok(res.stdout.includes("| qa | 300 | 1 | 0 | 0 | 300 | 0 | 0 |"), res.stdout);
  assert.ok(res.stdout.includes("| total | - | 2 | 1 | 1 | 1300 | 1000 | 1000 |"), res.stdout);
  for (const text of ["secret-app", "home", "SKILL.md", "testing", dir, "one.jsonl"]) assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
});

test("contrast: alternating skills are all returns, and a skill read in an earlier session is never a return", () => {
  // Session one alternates build and qa (two returns, no repeat). Session two reads qa then build: both first reads,
  // although build was read in session one. Session three reads qa twice in a row: an immediate repeat only.
  const dir = fixture({
    one: [entry("build"), entry("qa"), bash("cat .agents/skills/build/SKILL.md"), entry("qa")],
    two: [entry("qa"), entry("build")],
    three: [entry("qa"), bash("sed -n 1,40p .agents/skills/qa/SKILL.md")],
  });
  const json = report(dir);
  assert.deepEqual(json.skills, { build: row(1000, 2, 0, 1), qa: row(300, 3, 1, 1) });
  assert.deepEqual(json.total, { first: 5, immediate: 1, returns: 2, firstBytes: 2900, immediateBytes: 300, returnBytes: 1300 });
  assert.deepEqual([json.sessions, json.measuredSessions, json.returnSessions, json.entryReads], [3, 3, 1, 8]);
});

test("classify keeps the three kinds apart in log order", () => {
  assert.deepEqual(classify(["build", "build", "qa", "build"]).map((r) => r.kind), ["first", "immediate", "first", "returns"]);
  assert.deepEqual(classify(["build", "qa", "qa", "build", "build"]).map((r) => r.kind), ["first", "first", "immediate", "returns", "immediate"]);
  assert.deepEqual(classify([]), []);
});

test("a skill outside the kit separates two reads but is counted unpriced, never named or sized", () => {
  const out = handoffReturn([["build", "private-skill", "build", "private-skill"]], { build: 1000 });
  assert.deepEqual(out.skills, { build: row(1000, 1, 0, 1) });
  assert.deepEqual(out.unpriced, { first: 1, immediate: 0, returns: 1 });
  assert.ok(!JSON.stringify(out).includes("private-skill"));
});

test("empty input is unmeasured, not a zero-cost success", () => {
  const out = handoffReturn([], { build: 1000 });
  assert.equal(out.status, "unmeasured");
  assert.deepEqual(out.total, { first: 0, immediate: 0, returns: 0, firstBytes: 0, immediateBytes: 0, returnBytes: 0 });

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
