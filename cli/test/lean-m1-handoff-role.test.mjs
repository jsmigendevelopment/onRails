// #3097 slice 5: scripts/lean/handoff-role.mjs prices the same skill's reads per explicitly grouped role (builder,
// reviewer), each role with its own session count, bytes and per-session cost, against one kit inventory.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";
import { handoffRole, parseArgs } from "../../scripts/lean/handoff-role.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/handoff-role.mjs", import.meta.url));
const read = (file) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: file } }] } });
const bash = (command) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });
const skill = (name) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: name } }] } });
const entry = (name) => read(`/home/x/secret-app/.agents/skills/${name}/SKILL.md`);
const reference = (name, file) => read(`/home/x/secret-app/.agents/skills/${name}/references/${file}`);

// 1000 UTF-8 bytes, with two-byte characters so a character count would be wrong.
const BUILD_1000 = `${"é".repeat(100)}${"x".repeat(800)}`;

/** `roles`: { role: { session: [log lines] } }, written to sessions/<role>/<session>.jsonl. */
function fixture(roles) {
  const dir = tmp("onrails-handoff-role-");
  const files = {
    "build/SKILL.md": BUILD_1000,
    "build/references/testing.md": "t".repeat(200),
    "pr-review/SKILL.md": "p".repeat(300),
    "pr-review/references/checks.md": "c".repeat(40),
  };
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(join(dir, "skills", rel, ".."), { recursive: true });
    writeFileSync(join(dir, "skills", rel), body);
  }
  for (const [role, sessions] of Object.entries(roles)) {
    mkdirSync(join(dir, "sessions", role), { recursive: true });
    for (const [name, lines] of Object.entries(sessions)) writeFileSync(join(dir, "sessions", role, `${name}.jsonl`), `${lines.join("\n")}\n`);
  }
  return dir;
}

const args = (dir, roles, json = true) => [...(json ? ["--json"] : []), "--skills", join(dir, "skills"), ...roles.flatMap((r) => ["--role", r, join(dir, "sessions", r)])];
const run = (a) => spawnSync(process.execPath, [SCRIPT, ...a], { encoding: "utf8" });
const report = (dir, roles, status = 0) => {
  const res = run(args(dir, roles));
  assert.equal(res.status, status, res.stderr);
  return JSON.parse(res.stdout);
};
const row = (sessions, entryReads, entryBytes, referenceReads, referenceBytes) => {
  const bytes = entryBytes + referenceBytes;
  return { sessions, entryReads, entryBytes, referenceReads, referenceBytes, bytes, perSession: Math.round(bytes / sessions) };
};
const role = (sessions, measuredSessions, bytes, unresolved = 0, unpriced = 0) =>
  ({ status: measuredSessions ? "measured" : "unmeasured", sessions, measuredSessions, bytes, perSession: measuredSessions ? Math.round(bytes / measuredSessions) : 0, unresolved, unpriced });

test("AC-12-5: one build entry read in one role and two in another: each role has its own sessions, bytes and per-session cost", () => {
  const dir = fixture({
    builder: { a: [skill("build"), entry("build")] },
    reviewer: { b: [entry("build"), bash("cat .agents/skills/build/SKILL.md")] },
  });
  const json = report(dir, ["builder", "reviewer"]);
  assert.equal(json.status, "measured");
  assert.deepEqual(json.skills, { build: { builder: row(1, 1, 1000, 0, 0), reviewer: row(1, 2, 2000, 0, 0) } });
  assert.deepEqual(json.roles, { builder: role(1, 1, 1000), reviewer: role(1, 1, 2000) });

  const res = run(args(dir, ["builder", "reviewer"], false));
  assert.equal(res.status, 0, res.stderr);
  assert.ok(res.stdout.includes("| build | builder | 1 | 1 | 1000 | 0 | 0 | 1000 | 1000 |"), res.stdout);
  assert.ok(res.stdout.includes("| build | reviewer | 1 | 2 | 2000 | 0 | 0 | 2000 | 2000 |"), res.stdout);
  assert.ok(res.stdout.includes("- reviewer: 1 of 1 sessions read kit skill files, 2000 bytes, 2000 per measured session."), res.stdout);
  for (const text of ["secret-app", "home", "SKILL.md", dir, "a.jsonl", "b.jsonl"]) assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
});

test("contrast: the same two reads split over two sessions halve the per-session cost; references, other skills and denominators", () => {
  const dir = fixture({
    // Two build entry reads, one per session, plus a session with no skill-file read: three sessions, two measured.
    builder: { a: [entry("build"), reference("build", "testing.md")], b: [entry("build")], c: [skill("build")] },
    // pr-review once, build twice in one session, a missing kit file and a skill outside the kit.
    reviewer: { d: [entry("pr-review"), reference("pr-review", "checks.md"), entry("build"), entry("build"), reference("build", "missing.md"), entry("private-skill")] },
  });
  const json = report(dir, ["builder", "reviewer"]);
  assert.deepEqual(json.skills, {
    build: { builder: row(2, 2, 2000, 1, 200), reviewer: row(1, 2, 2000, 0, 0) },
    "pr-review": { reviewer: row(1, 1, 300, 1, 40) },
  });
  assert.equal(json.skills.build.builder.perSession, 1100);
  assert.equal(json.skills.build.reviewer.perSession, 2000);
  assert.deepEqual(json.roles, { builder: role(3, 2, 2200), reviewer: role(1, 1, 2340, 1, 1) });
  assert.ok(!JSON.stringify(json).includes("private-skill"));
  assert.ok(!JSON.stringify(json).includes("missing"));
});

test("a role with no priced read is unmeasured, and empty input is never a zero-cost success", () => {
  const out = handoffRole([{ role: "builder", sequences: [] }, { role: "reviewer", sequences: [] }], new Map(), new Set(["build"]));
  assert.equal(out.status, "unmeasured");
  assert.deepEqual(out.roles.builder, role(0, 0, 0));
  assert.deepEqual(out.skills, {});
  assert.equal(handoffRole([], new Map(), new Set()).status, "unmeasured");

  const dir = fixture({ builder: { a: [entry("build")] }, reviewer: { b: [skill("build")], c: [] } });
  const json = report(dir, ["builder", "reviewer"], 1);
  assert.equal(json.status, "unmeasured");
  assert.deepEqual(json.roles.builder, role(1, 1, 1000));
  assert.deepEqual(json.roles.reviewer, role(2, 0, 0));
  const text = run(args(dir, ["builder", "reviewer"], false));
  assert.equal(text.status, 1);
  assert.ok(text.stdout.includes("- reviewer: unmeasured, no priced skill-file read in 2 sessions."), text.stdout);
});

test("roles are explicit: fewer than two, a repeated role, a bad name or a log in two roles fail", () => {
  assert.deepEqual(parseArgs(["--role", "builder", "/a", "/b", "--role", "reviewer", "/c"]).groups,
    [{ role: "builder", paths: ["/a", "/b"] }, { role: "reviewer", paths: ["/c"] }]);
  for (const bad of [[], ["/a"], ["--role", "builder", "/a"], ["--role", "builder", "/a", "--role", "builder", "/b"],
    ["--role", "Bad Name", "/a", "--role", "reviewer", "/b"], ["--role", "builder", "--role", "reviewer", "/b"]]) {
    assert.throws(() => parseArgs(bad), /usage/);
  }
  assert.equal(run([]).status, 2);
  const dir = fixture({ builder: { a: [entry("build")] }, reviewer: { b: [entry("build")] } });
  const twice = run(["--skills", join(dir, "skills"), "--role", "builder", join(dir, "sessions"), "--role", "reviewer", join(dir, "sessions", "reviewer")]);
  assert.equal(twice.status, 2);
  const res = run(["--role", "builder", "/nowhere/secret-app/log.jsonl", "--role", "reviewer", "/nowhere/x"]);
  assert.equal(res.status, 2);
  assert.ok(!res.stderr.includes("secret-app"));
});
