// #2971 slice 3: scripts/lean/reference-reach.mjs counts, per skill, the sessions that read only the entry, the entry
// and a reference, or a reference only. Synthetic offline transcripts, written here; one file is one session.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";
import { referenceReach } from "../../scripts/lean/reference-reach.mjs";
import { countLoadKinds } from "../../scripts/lean/load-kinds.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/lean/reference-reach.mjs", import.meta.url));
const NAMES = ["ask", "build", "qa"];
const PRIVATE = "/home/sekret-user/secret-app";

const read = (file) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: file } }] } });
const bash = (command) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command } }] } });
const slash = (skill) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill } }] } });
const user = (text) => JSON.stringify({ type: "user", message: { role: "user", content: text } });

/** Writes each session's lines to its own file in a fresh folder; returns the folder and the file paths. */
function transcripts(sessions) {
  const dir = tmp("onrails-ref-reach-");
  const files = Object.entries(sessions).map(([name, lines]) => {
    const file = join(dir, `${name}.jsonl`);
    writeFileSync(file, `${lines.join("\n")}\n`);
    return file;
  });
  return { dir, files };
}

function skillsDir() {
  const dir = tmp("onrails-ref-reach-skills-");
  for (const n of NAMES) mkdirSync(join(dir, n));
  return dir;
}

const run = (args) => spawnSync(process.execPath, [SCRIPT, "--skills", skillsDir(), ...args], { encoding: "utf8", env: safeEnv() });

// The example: one session reads build's entry only, one reads the entry and two references, one opens a reference
// directly. The entry-only session reads its entry twice, and ask is only invoked by slash, to catch double counting.
const EXAMPLE = {
  a: [user("build issue 12 in secret-app"), read(`${PRIVATE}/.agents/skills/build/SKILL.md`), bash("cat .agents/skills/build/SKILL.md"), slash("ask")],
  b: [
    read(".agents/skills/build/SKILL.md"),
    read(".agents/skills/build/references/tests.md"),
    bash("sed -n 1,40p .agents/skills/build/references/slices.md"),
  ],
  c: [read(".agents/skills/build/references/tests.md"), read(".agents/skills/made-up-skill/SKILL.md")],
};

// The unchanged control: the same sessions with no reference moved, so every read is the entry.
const CONTROL = {
  a: [read(`${PRIVATE}/.agents/skills/build/SKILL.md`), bash("cat .agents/skills/build/SKILL.md"), slash("ask")],
  b: [read(".agents/skills/build/SKILL.md")],
  c: [read(".agents/skills/build/SKILL.md"), read(".agents/skills/made-up-skill/SKILL.md")],
};

test("AC-191413-3: entry only, entry and references, and a reference opened directly count one session each", () => {
  const { files } = transcripts(EXAMPLE);
  const res = run(files);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^\| build \| 1 \| 1 \| 1 \| 3 \| 3 \|$/m);
  assert.match(res.stdout, /^\| ask \| 0 \| 0 \| 0 \| 1 \| 3 \|$/m, "a slash invocation reaches the skill but reads no file");
  assert.match(res.stdout, /^\| qa \| 0 \| 0 \| 0 \| 0 \| 3 \|$/m);
  assert.match(res.stdout, /^\| \(other\) \| 1 \| 0 \| 0 \| 1 \| 3 \|$/m);
});

test("AC-191413-3 control: with nothing moved to references, every session reads the entry only", () => {
  const { files } = transcripts(CONTROL);
  const report = referenceReach(files, NAMES);
  assert.deepEqual(report.skills.build, { entryOnly: 3, both: 0, referenceOnly: 0, reached: 3 });
  assert.deepEqual(report.skills.ask, { entryOnly: 0, both: 0, referenceOnly: 0, reached: 1 });
});

test("the same transcripts give the same counts as files, as their folder, and as --json", () => {
  const { dir, files } = transcripts(EXAMPLE);
  const expected = {
    sessions: 3,
    skills: {
      ask: { entryOnly: 0, both: 0, referenceOnly: 0, reached: 1 },
      build: { entryOnly: 1, both: 1, referenceOnly: 1, reached: 3 },
      qa: { entryOnly: 0, both: 0, referenceOnly: 0, reached: 0 },
      "(other)": { entryOnly: 1, both: 0, referenceOnly: 0, reached: 1 },
    },
  };
  assert.deepEqual(referenceReach(files, NAMES), expected);
  assert.deepEqual(referenceReach([dir], NAMES), expected);
  const json = run(["--json", ...files]);
  assert.equal(json.status, 0, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), expected);
});

test("the session split agrees with load-kinds.mjs: raw entry and reference reads stay with the right kind", () => {
  const { files } = transcripts(EXAMPLE);
  const raw = countLoadKinds(files, NAMES).skills.build;
  assert.deepEqual(raw, { loads: 6, entry: 3, reference: 3 });
  const s = referenceReach(files, NAMES).skills.build;
  assert.equal(s.entryOnly + s.both, 2, "two sessions read the entry, though it was read three times");
  assert.equal(s.both + s.referenceOnly, 2, "two sessions read a reference, though references were read three times");
});

test("the report holds only kit skill names and counts, never a transcript line or path", () => {
  const { dir, files } = transcripts(EXAMPLE);
  const out = run(files).stdout;
  for (const text of ["sekret-user", "secret-app", "made-up-skill", "issue 12", "tests.md", "slices.md", dir]) {
    assert.ok(!out.includes(text), `"${text}" leaked`);
  }
});

test("a missing transcript path or no path fails with exit 2 and does not echo the path", () => {
  const missing = run(["/nowhere/secret-app/session.jsonl"]);
  assert.equal(missing.status, 2);
  assert.ok(!missing.stderr.includes("secret-app"));
  assert.equal(run([]).status, 2);
});
