// #3097 slice 4: scripts/lean/handoff-first.mjs prices a session's first task (its first entry read and every skill-file
// read up to the next skill's entry read) by the files it opened, leaves the next task out and keeps startup bytes apart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";
import { firstTask, handoffFirst } from "../../scripts/lean/handoff-first.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/handoff-first.mjs", import.meta.url));
const read = (file) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: file } }] } });
const bash = (command) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });
const skill = (name) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: name } }] } });
const entry = (name) => read(`/home/x/secret-app/.agents/skills/${name}/SKILL.md`);
const reference = (name, file) => read(`/home/x/secret-app/.agents/skills/${name}/references/${file}`);

// 1000 UTF-8 bytes, with two-byte characters so a character count would be wrong.
const BUILD_1000 = `${"é".repeat(100)}${"x".repeat(800)}`;

function fixture(sessions) {
  const dir = tmp("onrails-handoff-first-");
  const files = {
    "build/SKILL.md": BUILD_1000,
    "build/references/testing.md": "t".repeat(200),
    "build/references/figures.md": "f".repeat(100),
    "qa/SKILL.md": "q".repeat(300),
    "qa/references/smoke.md": "s".repeat(40),
    "ask/SKILL.md": "a".repeat(50),
  };
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(join(dir, "skills", rel, ".."), { recursive: true });
    writeFileSync(join(dir, "skills", rel), body);
  }
  // A repo root for context-size.mjs: 400 B of instructions per target, no skill listing, no hook.
  mkdirSync(join(dir, "root"));
  writeFileSync(join(dir, "root", "AGENTS.md"), "r".repeat(400));
  writeFileSync(join(dir, "root", "CLAUDE.md"), "@AGENTS.md");
  mkdirSync(join(dir, "sessions"));
  for (const [name, lines] of Object.entries(sessions)) writeFileSync(join(dir, "sessions", `${name}.jsonl`), `${lines.join("\n")}\n`);
  return dir;
}

const args = (dir, json = true) => [...(json ? ["--json"] : []), "--skills", join(dir, "skills"), "--root", join(dir, "root"), join(dir, "sessions")];
const run = (a) => spawnSync(process.execPath, [SCRIPT, ...a], { encoding: "utf8" });
const report = (dir) => {
  const res = run(args(dir));
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(res.stdout);
};
const row = (sessions, entryReads, entryBytes, referenceReads, referenceBytes) => {
  const bytes = entryBytes + referenceBytes;
  return { sessions, entryReads, entryBytes, referenceReads, referenceBytes, bytes, perSession: Math.round(bytes / sessions) };
};

test("AC-12-4: an entry and two reference reads, then a different skill: the first path holds all three, not the next task, startup apart", () => {
  const dir = fixture({ one: [entry("build"), reference("build", "testing.md"), skill("qa"), reference("build", "figures.md"), entry("qa"), reference("qa", "smoke.md")] });
  const json = report(dir);
  assert.equal(json.status, "measured");
  assert.deepEqual(json.skills, { build: row(1, 1, 1000, 2, 300) });
  assert.deepEqual(json.total, { sessions: 1, entryReads: 1, entryBytes: 1000, referenceReads: 2, referenceBytes: 300, bytes: 1300, perSession: 1300 });
  assert.deepEqual([json.sessions, json.measuredSessions, json.endedByNextSkill, json.endedByLogEnd], [1, 1, 1, 0]);
  // qa's entry and reference are the next task: counted as later reads only, never in the first path's bytes.
  assert.deepEqual([json.laterReads, json.beforeEntry, json.unresolved, json.unpriced.sessions], [2, 0, 0, 0]);
  // Startup comes from context-size.mjs and is never added to the first task.
  assert.deepEqual(json.startup, { "claude-code": 400, codex: 400 });

  const res = run(args(dir, false));
  assert.equal(res.status, 0, res.stderr);
  assert.ok(res.stdout.includes("| build | 1 | 1 | 1000 | 2 | 300 | 1300 | 1300 |"), res.stdout);
  assert.ok(res.stdout.includes("| total | 1 | 1 | 1000 | 2 | 300 | 1300 | 1300 |"), res.stdout);
  assert.ok(res.stdout.includes("Not counted: 2 later reads"), res.stdout);
  assert.ok(res.stdout.includes("Startup bytes, apart: claude-code 400, codex 400."), res.stdout);
  assert.ok(!/\| qa \|/.test(res.stdout), res.stdout);
  for (const text of ["secret-app", "home", "SKILL.md", "testing", "figures", dir, "one.jsonl"]) assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
});

test("contrast: repeats and other skills' references stay in the first task, sessions never chain, early references stay out", () => {
  const dir = fixture({
    // A reference before any entry read, then qa twice and a build reference (all qa's first task), then build: later.
    one: [reference("qa", "smoke.md"), entry("qa"), bash("cat .agents/skills/qa/SKILL.md"), reference("build", "testing.md"), entry("build"), reference("build", "figures.md")],
    // build was the next task in session one, but here it is the first task; it runs to the end of the log.
    two: [entry("build"), bash("sed -n 1,9p .agents/skills/build/references/testing.md .agents/skills/build/references/testing.md"), reference("build", "missing.md")],
    // No skill-file read at all: not measured.
    three: [skill("build")],
    // A first task outside the kit is unpriced and unnamed; its next skill is still later work.
    four: [entry("private-skill"), entry("build")],
  });
  const json = report(dir);
  assert.deepEqual(json.skills, { build: row(1, 1, 1000, 1, 200), qa: row(1, 2, 600, 1, 200) });
  assert.deepEqual(json.total, { sessions: 2, entryReads: 3, entryBytes: 1600, referenceReads: 2, referenceBytes: 400, bytes: 2000, perSession: 1000 });
  assert.deepEqual([json.sessions, json.measuredSessions, json.endedByNextSkill, json.endedByLogEnd], [4, 3, 2, 1]);
  assert.deepEqual([json.laterReads, json.beforeEntry, json.unresolved, json.unpriced.sessions], [3, 1, 1, 1]);
  assert.deepEqual(json.startup, { "claude-code": 400, codex: 400 });
  assert.ok(!JSON.stringify(json).includes("private-skill"));
  assert.ok(!JSON.stringify(json).includes("missing"));
});

test("firstTask splits at the next skill's entry read, not at a repeat or a reference", () => {
  const r = (skillName, file = "SKILL.md") => ({ skill: skillName, file, entry: file === "SKILL.md" });
  const split = firstTask([r("ask", "references/x.md"), r("build"), r("qa", "references/y.md"), r("build"), r("qa"), r("build")]);
  assert.equal(split.skill, "build");
  assert.equal(split.path.length, 3);
  assert.deepEqual([split.before, split.later, split.ended], [1, 2, "next"]);
  assert.deepEqual(firstTask([r("build", "references/x.md")]), { skill: null, path: [], later: 0, before: 1, ended: null });
  assert.equal(firstTask([r("build")]).ended, "end");
});

test("empty input is unmeasured, not a zero-cost success", () => {
  const out = handoffFirst([], new Map(), new Set(["build"]), { codex: 1 });
  assert.equal(out.status, "unmeasured");
  assert.deepEqual(out.total, { sessions: 0, entryReads: 0, entryBytes: 0, referenceReads: 0, referenceBytes: 0, bytes: 0, perSession: 0 });

  const dir = fixture({ one: [skill("build"), reference("build", "testing.md")], two: [] });
  const res = run(args(dir));
  assert.equal(res.status, 1, res.stderr);
  const json = JSON.parse(res.stdout);
  assert.equal(json.status, "unmeasured");
  assert.deepEqual([json.sessions, json.measuredSessions, json.beforeEntry], [2, 0, 1]);
  const text = run(args(dir, false));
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
