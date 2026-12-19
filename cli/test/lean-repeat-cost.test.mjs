// #2971 slice 2: scripts/lean/repeat-cost.mjs prices first SKILL.md reads per session apart from repeat reads in that
// session, from session-overlap.mjs counts and skill-cost.mjs entry sizes. Commands alone add no bytes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";
import { repeatCost } from "../../scripts/lean/repeat-cost.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/repeat-cost.mjs", import.meta.url));
const read = (file) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: file } }] } });
const bash = (command) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });
const skill = (name) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: name } }] } });
const slash = (name) => JSON.stringify({ type: "user", message: { content: `<command-name>/${name}</command-name>` } });

const BUILD = "/home/x/secret-app/.agents/skills/build/SKILL.md";
// 1000 UTF-8 bytes, with two-byte characters so a character count would be wrong.
const ENTRY_1000 = `${"é".repeat(100)}${"x".repeat(800)}`;

function fixture(sessions) {
  const dir = tmp("onrails-repeat-cost-");
  for (const name of ["ask", "build"]) mkdirSync(join(dir, "skills", name), { recursive: true });
  writeFileSync(join(dir, "skills", "build", "SKILL.md"), ENTRY_1000);
  writeFileSync(join(dir, "skills", "ask", "SKILL.md"), "a".repeat(300));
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

test("AC-191413-2: three reads of a 1000-byte entry in one session and one in another give 2000 first-read and 2000 repeat bytes", () => {
  // Session one: three entry reads plus a slash command and a Skill call. Session two: one entry read.
  const dir = fixture({
    one: [slash("build"), read(BUILD), skill("build"), bash("cat .agents/skills/build/SKILL.md"), read(BUILD)],
    two: [read(BUILD), read("/home/x/secret-app/.agents/skills/build/references/testing.md")],
  });
  const json = report(dir);
  assert.deepEqual(json.skills, { build: { entryBytes: 1000, first: 2, repeat: 2, firstBytes: 2000, repeatBytes: 2000, commands: 2 } });
  assert.deepEqual(json.total, { first: 2, repeat: 2, firstBytes: 2000, repeatBytes: 2000, commands: 2 });
  assert.equal(json.sessions, 2);
  assert.deepEqual(json.unpriced, { first: 0, repeat: 0 });

  const res = run(["--skills", join(dir, "skills"), join(dir, "sessions")]);
  assert.equal(res.status, 0, res.stderr);
  assert.ok(res.stdout.includes("| build | 1000 | 2 | 2 | 2000 | 2000 | 2 |"), res.stdout);
  assert.ok(res.stdout.includes("| total | - | 2 | 2 | 2000 | 2000 | 2 |"), res.stdout);
  for (const text of ["secret-app", "home", "SKILL.md", "testing", dir, "one.jsonl"]) assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
});

test("unchanged control: one read per session is all first-read bytes and no repeat bytes", () => {
  const dir = fixture({ one: [read(BUILD)], two: [bash("sed -n 1,40p .agents/skills/build/SKILL.md")] });
  assert.deepEqual(report(dir).skills.build, { entryBytes: 1000, first: 2, repeat: 0, firstBytes: 2000, repeatBytes: 0, commands: 0 });
});

test("a slash command or Skill call alone adds no file bytes", () => {
  const dir = fixture({ one: [slash("build"), skill("build")], two: [skill("ask")] });
  const json = report(dir);
  assert.deepEqual(json.total, { first: 0, repeat: 0, firstBytes: 0, repeatBytes: 0, commands: 3 });
  assert.equal(json.skills.build.firstBytes + json.skills.build.repeatBytes, 0);
});

test("a skill outside the kit is counted unpriced, never named or sized", () => {
  const out = repeatCost({ sessions: 1, skills: { "(other)": { first: 1, repeat: 2, references: 0, commands: 0 } } }, { build: 1000 });
  assert.deepEqual(out.skills, {});
  assert.deepEqual(out.unpriced, { first: 1, repeat: 2 });
  assert.equal(out.total.firstBytes + out.total.repeatBytes, 0);
});

test("bad arguments and a missing log path fail without echoing the path", () => {
  assert.equal(run([]).status, 2);
  assert.equal(run(["--nope", "/x"]).status, 2);
  const res = run(["/nowhere/secret-app/log.jsonl"]);
  assert.equal(res.status, 2);
  assert.ok(!res.stderr.includes("secret-app"));
});
