// #2668: scripts/lean/session-overlap.mjs separates repeat SKILL.md reads within one session from first reads, sums them
// per skill across sessions, keeps commands and reference reads apart, and reports counts and kit skill names only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { tmp } from "./helpers.mjs";
import { addSession } from "../../scripts/lean/session-overlap.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/session-overlap.mjs", import.meta.url));
const read = (file) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: file } }] } });
const bash = (command) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });
const skill = (name) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: name } }] } });
const codex = (cmd) => JSON.stringify({ type: "response_item", payload: { type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd }) } });

const BUILD = "/home/x/secret-app/.agents/skills/build/SKILL.md";
// Session one reads build's entry three times (Read, shell, Codex) and runs it as a command once.
const ONE = [read(BUILD), bash("cat .agents/skills/build/SKILL.md"), skill("build"), codex("sed -n 1,80p .agents/skills/build/SKILL.md")];
// Session two reads build's entry once and an ask reference once; user text that names a SKILL.md is not a read.
const TWO = [
  read(BUILD),
  read("/home/x/secret-app/.agents/skills/ask/references/voice.md"),
  JSON.stringify({ type: "user", message: { content: "read .agents/skills/ask/SKILL.md" } }),
];

function fixture() {
  const dir = tmp("onrails-session-overlap-");
  for (const name of ["ask", "build", "qa"]) mkdirSync(join(dir, "skills", name), { recursive: true });
  mkdirSync(join(dir, "sessions"));
  writeFileSync(join(dir, "sessions", "one.jsonl"), `${ONE.join("\n")}\n`);
  writeFileSync(join(dir, "sessions", "two.jsonl"), `${TWO.join("\n")}\n`);
  return dir;
}

const run = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });

test("AC-2668-1: three build reads in one session and one in another give two first reads and two repeats, ask zero full reads", () => {
  const dir = fixture();
  const res = run(["--skills", join(dir, "skills"), join(dir, "sessions")]);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, [
    "Skill entry reads per session, summed over 2 sessions (counts only).",
    "",
    "| Skill | First reads | Repeat reads | Reference reads | Commands |",
    "|---|---|---|---|---|",
    "| ask | 0 | 0 | 1 | 0 |",
    "| build | 2 | 2 | 0 | 1 |",
    "| total | 2 | 2 | 1 | 1 |",
    "",
  ].join("\n"));
  // Not an empty report, and not a global average (four reads over two sessions would be two each, no repeats).
  const json = JSON.parse(run(["--json", "--skills", join(dir, "skills"), join(dir, "sessions")]).stdout);
  assert.deepEqual(json, {
    sessions: 2,
    skills: { ask: { first: 0, repeat: 0, references: 1, commands: 0 }, build: { first: 2, repeat: 2, references: 0, commands: 1 } },
    total: { first: 2, repeat: 2, references: 1, commands: 1 },
  });
  for (const text of ["secret-app", "home", "SKILL.md", "voice", dir, "one.jsonl"]) assert.ok(!res.stdout.includes(text), `"${text}" leaked`);
});

test("a repeat is per session: the same reads in one session make one first read and three repeats", () => {
  const skills = addSession({}, [...ONE, read(BUILD)].join("\n"), ["ask", "build"]);
  assert.deepEqual(skills.build, { first: 1, repeat: 3, references: 0, commands: 1 });
});

test("a skill outside the kit counts as (other), never by its own name", () => {
  const skills = addSession({}, read("/p/.agents/skills/private-thing/SKILL.md"), ["build"]);
  assert.deepEqual(Object.keys(skills), ["(other)"]);
});

test("bad arguments and a missing log path fail without echoing the path", () => {
  assert.equal(run([]).status, 2);
  assert.equal(run(["--nope", "/x"]).status, 2);
  const res = run(["/nowhere/secret-app/log.jsonl"]);
  assert.equal(res.status, 2);
  assert.ok(!res.stderr.includes("secret-app"));
});
