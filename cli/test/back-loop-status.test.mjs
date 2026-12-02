// #1134: /back's loop check counts a running coordinator session. Cases are written out, not computed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { safeEnv, tmp } from "./helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../.agents/skills/back/scripts/loop-status.mjs", import.meta.url));
const BACK = readFileSync(fileURLToPath(new URL("../../.agents/skills/back/SKILL.md", import.meta.url)), "utf8");
const dir = tmp("onrails-loop-status-");

/** Writes `content` (a string or a Buffer) as the session list and runs the check on its absolute path. */
function check(content, name = "sessions.json") {
  const file = join(dir, name);
  writeFileSync(file, content);
  return run(["--sessions", file]);
}
function run(args) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: safeEnv() });
  return { code: r.status, out: r.stdout.trim() };
}
const list = (...sessions) => JSON.stringify(sessions);

test("AC-1134-1: WHEN the session list shows a running coordinator for this repo THEN the check reports the loop as running", () => {
  assert.deepEqual(check(list({ role: "builder", status: "idle" }, { role: "coordinator", status: "running" })), { code: 0, out: "running" });
});

test("AC-1134-2: WHEN the session list can't be read, is malformed or names no coordinator THEN the check reports unknown", () => {
  const unknown = { code: 0, out: "unknown" };
  assert.deepEqual(run(["--sessions", join(dir, "missing.json")]), unknown, "unreadable");
  assert.deepEqual(run([]), unknown, "no list given");
  assert.deepEqual(check("not json"), unknown, "not JSON");
  assert.deepEqual(check('{"role":"coordinator","status":"running"}'), unknown, "not an array");
  assert.deepEqual(check(Buffer.from([0x5b, 0xff, 0x5d])), unknown, "invalid UTF-8");
  assert.deepEqual(check(list({ role: "", status: "running" })), unknown, "blank role");
  assert.deepEqual(check(list({ role: "coordinator", status: "  " })), unknown, "blank status");
  assert.deepEqual(check(list({ role: "builder", status: "running" })), unknown, "no coordinator");
  assert.deepEqual(check(list({ role: "coordinator", status: "idle" })), unknown, "coordinator not running");
  assert.deepEqual(check("[]"), unknown, "empty list");
  assert.deepEqual(check(list({ role: "builder", status: "running" }, { role: 3, status: "x" })), unknown, "one bad entry");
});

test("AC-1134-2: /back on Full starts the loop when nothing is known to run, and says it could not list sessions", () => {
  assert.match(BACK, /unknown[^\n]*could not list sessions|could not list sessions[^\n]*unknown/i);
  assert.match(BACK, /loop-status\.mjs/);
});

test("AC-1134-3: WHEN /back's steps run in separate shells THEN the list's absolute path is passed explicitly", () => {
  // Two separate processes, as two shells would be: the first makes the folder, the second gets only the path.
  const first = spawnSync("mktemp", ["-d"], { encoding: "utf8", env: safeEnv() });
  const path = join(first.stdout.trim(), "sessions.json");
  writeFileSync(path, '[{"role":"coordinator","status":"running"}]');
  assert.match(path, /^\//, "an absolute path");
  const second = spawnSync(process.execPath, [SCRIPT, "--sessions", path], { encoding: "utf8", env: safeEnv() });
  assert.equal(second.stdout.trim(), "running");
  assert.deepEqual(run(["--sessions", "sessions.json"]), { code: 0, out: "unknown" }, "a relative path is never trusted");
  const line = BACK.split("\n").find((l) => l.includes("loop-status.mjs"));
  assert.ok(line, "the skill names the check");
  assert.match(line, /--sessions <C>\/sessions\.json/);
  assert.doesNotMatch(line, /\$[A-Za-z_{]/, "no shell variable from an earlier step");
});
