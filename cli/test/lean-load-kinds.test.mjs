// #2620: scripts/lean/load-kinds.mjs splits a skill's file loads into entry and reference reads. Synthetic input only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { countLogs, skillNames } from "../../scripts/lean/usage.mjs";
import { countLoadKinds } from "../../scripts/lean/load-kinds.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/load-kinds.mjs", import.meta.url));
const read = (path) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: `/kit/.agents/skills/${path}` } }] } });

/** A skills folder (ask, build) and one session log: the given ask reads, a build entry read and a private shell line. */
function fixture(askReads) {
  const dir = tmp("onrails-lean-kinds-");
  put(dir, "skills/ask/SKILL.md", "a");
  put(dir, "skills/build/SKILL.md", "b");
  const lines = [...askReads.map(read), read("build/SKILL.md"), read("private-project/SKILL.md"), "$ cat secret-project/notes.txt"];
  put(dir, "logs/session.jsonl", `${lines.join("\n")}\n`);
  return dir;
}

const EXAMPLE = ["ask/SKILL.md", "ask/references/voice.md", "ask/references/preflight.md"];
const run = (dir, ...flags) =>
  spawnSync(process.execPath, [SCRIPT, ...flags, "--skills", join(dir, "skills"), join(dir, "logs")], { encoding: "utf8", env: safeEnv() });

test("AC-2620-1: one ask entry read and two different ask references are one entry and two reference reads of three loads", () => {
  const out = run(fixture(EXAMPLE), "--json", "--skill", "ask");
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), { files: 1, skills: { ask: { loads: 3, entry: 1, reference: 2 } } });
});

test("AC-2620-1: the split follows the input, so neither the total nor a category is constant", () => {
  const out = run(fixture(["ask/SKILL.md", "ask/SKILL.md", "ask/references/voice.md"]), "--json", "--skill", "ask");
  assert.deepEqual(JSON.parse(out.stdout).skills.ask, { loads: 3, entry: 2, reference: 1 });
  const fewer = run(fixture(["ask/references/voice.md"]), "--json", "--skill", "ask");
  assert.deepEqual(JSON.parse(fewer.stdout).skills.ask, { loads: 1, entry: 0, reference: 1 });
});

test("the combined count matches usage.mjs's file loads for every skill", () => {
  const dir = fixture(EXAMPLE);
  const names = skillNames(join(dir, "skills"));
  const usage = countLogs([join(dir, "logs")], names).skills;
  const kinds = countLoadKinds([join(dir, "logs")], names).skills;
  for (const [name, k] of Object.entries(kinds)) {
    assert.equal(k.loads, usage[name].loads, name);
    assert.equal(k.entry + k.reference, k.loads, name);
  }
  assert.deepEqual(kinds["(other)"], { loads: 1, entry: 1, reference: 0 });
});

test("the text report holds kit names and counts only", () => {
  const out = run(fixture(EXAMPLE));
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^\| ask \| 3 \| 1 \| 2 \|$/m);
  assert.match(out.stdout, /^\| build \| 1 \| 1 \| 0 \|$/m);
  assert.doesNotMatch(out.stdout, /private-project|secret-project/);
});

test("bad arguments, an unknown skill and a missing log path exit 2", () => {
  assert.equal(spawnSync(process.execPath, [SCRIPT], { encoding: "utf8", env: safeEnv() }).status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT, "--nope", "x"], { encoding: "utf8", env: safeEnv() }).status, 2);
  assert.equal(run(fixture(EXAMPLE), "--skill", "nope").status, 2);
  const missing = spawnSync(process.execPath, [SCRIPT, join(tmp("onrails-lean-kinds-"), "absent")], { encoding: "utf8", env: safeEnv() });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /does not exist/);
});
