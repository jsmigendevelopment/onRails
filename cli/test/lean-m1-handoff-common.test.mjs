// #3097 slice 3: scripts/lean/handoff-common.mjs attributes each reference read to the skill whose entry was read
// last before it in the same session, finds references shared by more than one such skill path, and keeps reads
// before any entry read apart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";
import { attribute, handoffCommon } from "../../scripts/lean/handoff-common.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/handoff-common.mjs", import.meta.url));
const read = (file) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: file } }] } });
const bash = (command) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });
const skill = (name) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: name } }] } });
const entry = (name) => read(`/home/x/secret-app/.agents/skills/${name}/SKILL.md`);
const ref = (name, file) => read(`/home/x/secret-app/.agents/skills/${name}/references/${file}`);

// 200 UTF-8 bytes, with two-byte characters so a character count would be wrong.
const TESTING_200 = `${"é".repeat(50)}${"t".repeat(100)}`;

function fixture(sessions) {
  const dir = tmp("onrails-handoff-common-");
  for (const [name, body] of [["build", "b".repeat(1000)], ["qa", "q".repeat(300)], ["ask", "a".repeat(50)]]) {
    mkdirSync(join(dir, "skills", name, "references"), { recursive: true });
    writeFileSync(join(dir, "skills", name, "SKILL.md"), body);
  }
  writeFileSync(join(dir, "skills", "qa", "references", "testing.md"), TESTING_200);
  writeFileSync(join(dir, "skills", "build", "references", "evidence.md"), "e".repeat(80));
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

test("AC-12-3: build and ask each followed by qa's testing.md in separate sessions: attributed to both, one total per read, the initial unpaired read apart", () => {
  // Session one opens with an unpaired read of the same reference, then reads build's entry and the reference.
  // Session two reads ask's entry, a Skill call (no context change), then the reference.
  const dir = fixture({
    one: [ref("qa", "testing.md"), entry("build"), ref("qa", "testing.md")],
    two: [entry("ask"), skill("qa"), ref("qa", "testing.md")],
  });
  const json = report(dir);
  assert.equal(json.status, "measured");
  assert.deepEqual(json.references, {
    "qa:testing.md": { size: 200, contexts: 2, reads: 2, readBytes: 400, unpaired: 1, unpairedBytes: 200, precededBy: { ask: 1, build: 1 }, otherContexts: 0 },
  });
  assert.deepEqual(json.shared, { references: 1, reads: 2, readBytes: 400 });
  assert.deepEqual(json.total, { references: 1, reads: 2, readBytes: 400, unpaired: 1, unpairedBytes: 200 });
  assert.deepEqual([json.sessions, json.measuredSessions, json.unresolved], [2, 2, 0]);

  const res = run(["--skills", join(dir, "skills"), join(dir, "sessions")]);
  assert.equal(res.status, 0, res.stderr);
  assert.ok(res.stdout.includes("| qa:testing.md | 200 | 2 | 2 | 400 | 1 | 200 | ask 1, build 1 |"), res.stdout);
  assert.ok(res.stdout.includes("| total | - | - | 2 | 400 | 1 | 200 | - |"), res.stdout);
  assert.ok(res.stdout.includes("1 references shared by more than one skill path (2 reads, 400 bytes)"), res.stdout);
  for (const text of ["secret-app", "home", "SKILL.md", "references/", dir, "one.jsonl"]) assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
});

test("contrast: the same entry skill before a reference in two sessions is one path, not shared; contexts never chain", () => {
  // Sessions one and two both read build then qa's testing.md: one context, two reads. Session two then switches to
  // qa (by shell) and reads build's evidence.md, which session three reads first thing (unpaired, though build was
  // read in an earlier session). An unknown reference is unresolved.
  const dir = fixture({
    one: [entry("build"), ref("qa", "testing.md"), ref("qa", "nope.md")],
    two: [entry("build"), ref("qa", "testing.md"), bash("cat .agents/skills/qa/SKILL.md"), ref("build", "evidence.md")],
    three: [ref("build", "evidence.md")],
  });
  const json = report(dir);
  assert.deepEqual(json.references, {
    "build:evidence.md": { size: 80, contexts: 1, reads: 1, readBytes: 80, unpaired: 1, unpairedBytes: 80, precededBy: { qa: 1 }, otherContexts: 0 },
    "qa:testing.md": { size: 200, contexts: 1, reads: 2, readBytes: 400, unpaired: 0, unpairedBytes: 0, precededBy: { build: 2 }, otherContexts: 0 },
  });
  assert.deepEqual(json.shared, { references: 0, reads: 0, readBytes: 0 });
  assert.deepEqual(json.total, { references: 2, reads: 3, readBytes: 480, unpaired: 1, unpairedBytes: 80 });
  assert.deepEqual([json.sessions, json.measuredSessions, json.unresolved], [3, 2, 1]);
});

test("attribute follows the latest entry read and leaves reads before any entry unpaired", () => {
  const e = (skill) => ({ skill, file: "SKILL.md", entry: true });
  const r = (skill) => ({ skill, file: "references/x.md", entry: false });
  assert.deepEqual(attribute([r("qa"), e("build"), r("qa"), e("ask"), r("qa")]).map((x) => x.context), [null, "build", "ask"]);
  assert.deepEqual(attribute([]), []);
});

test("a context skill outside the kit counts as a context but is never named", () => {
  const files = new Map([["qa/references/testing.md", 200]]);
  const kit = new Set(["qa", "build"]);
  const out = handoffCommon([
    [{ skill: "private-skill", file: "SKILL.md", entry: true }, { skill: "qa", file: "references/testing.md", entry: false }],
    [{ skill: "build", file: "SKILL.md", entry: true }, { skill: "qa", file: "references/testing.md", entry: false }],
  ], files, kit);
  assert.deepEqual(out.references["qa:testing.md"], { size: 200, contexts: 2, reads: 2, readBytes: 400, unpaired: 0, unpairedBytes: 0, precededBy: { build: 1 }, otherContexts: 1 });
  assert.equal(out.shared.references, 1);
  assert.ok(!JSON.stringify(out).includes("private-skill"));
});

test("empty input, or only unpaired reads, is unmeasured, not a zero-cost success", () => {
  const out = handoffCommon([], new Map(), new Set());
  assert.equal(out.status, "unmeasured");
  assert.deepEqual(out.total, { references: 0, reads: 0, readBytes: 0, unpaired: 0, unpairedBytes: 0 });

  const dir = fixture({ one: [skill("build"), ref("qa", "testing.md")], two: [] });
  const res = run(["--json", "--skills", join(dir, "skills"), join(dir, "sessions")]);
  assert.equal(res.status, 1, res.stderr);
  const json = JSON.parse(res.stdout);
  assert.equal(json.status, "unmeasured");
  assert.deepEqual([json.sessions, json.measuredSessions, json.total.reads, json.total.unpaired], [2, 0, 0, 1]);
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
