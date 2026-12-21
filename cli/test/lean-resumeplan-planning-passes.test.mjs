import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

// #3894 slice 1: a review finding sends the plan back to the pass that owns it. The agent resuming the plan reads
// the issues entry (unchanged) and then the whole planning-passes reference, so only the reference's bytes change.
// The shorter reference must keep every plan field and pass number, the earliest rerun and the exit needed to file.
const SOURCE = ".agents/skills/issues/references/planning-passes.md";
const COPY = ".claude/skills/issues/references/planning-passes.md";
const SCRIPT = ".agents/skills/issues/scripts/plan-passes.mjs";
const root = new URL("../../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
// The whole reference (each host's copy) on the aimain base of this slice, 731cd7eb.
const BEFORE_BYTES = 3284;

const text = read(SOURCE);
const passes = text.split("\n## The passes\n")[1] ?? "";
const pass = (n) => passes.split(`**${n}. `)[1]?.split("\n**")[0] ?? "";

test("AC-12282106-1: WHEN the same task is repeated on both hosts THEN the reference takes fewer bytes and both copies match", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  const entry = read(".agents/skills/issues/SKILL.md");
  assert.equal(read(".claude/skills/issues/SKILL.md"), entry, "the entry both hosts read first is unchanged and in sync");
  assert.match(entry, /references\/planning-passes\.md/, "the route still reaches the reference");
  assert.ok(bytes(text) < BEFORE_BYTES, `planning-passes.md is ${bytes(text)} B, under ${BEFORE_BYTES} B`);
  assert.ok(bytes(entry) + bytes(text) < bytes(entry) + BEFORE_BYTES, "entry + reference is a shorter reading path");
});

test("AC-12282106-1: WHEN review reports two different passes THEN the passage names the earliest rerun and the exit needed to file", () => {
  const review = pass(5);
  assert.match(review, /writes each finding to `review` with the pass \(1 to 4\) that owns it/);
  assert.match(review, /Any finding fails the check\./);
  assert.match(review, /when findings name different passes, `loopBack` is the earliest; rerun from that pass/);
  assert.match(review, /fixing each finding in its own pass, through every later pass/);
  assert.match(review, /Clear `review`, then run `--pass 5` again\./);
  assert.match(pass(6), /^File\.\*\* Only once pass 5 exits 0, write each task as an issue/);
  assert.match(text, /Exit 0: next pass\. Exit 1: fix each error in the pass that owns it, then rerun\. Exit 2: the command or file is wrong\./);
  assert.match(text, /node \.agents\/skills\/issues\/scripts\/plan-passes\.mjs --pass <1-5> plan\.json/);
});

test("AC-12282106-1: WHEN the reference is shortened THEN every heading, pass number and plan field survives", () => {
  for (const h of ["# Planning in passes", "## The plan file", "## The passes"]) assert.ok(text.includes(`${h}\n`), `keeps ${h}`);
  const names = ["Context", "What", "Dependencies", "Files and overlap", "Milestones and priority", "Review", "File"];
  names.forEach((name, n) => assert.ok(passes.includes(`**${n}. ${name}.**`), `keeps pass ${n}. ${name}`));
  const example = JSON.parse(text.split("```json\n")[1].split("```")[0]);
  assert.deepEqual(Object.keys(example), ["context", "tasks", "review"]);
  assert.deepEqual(Object.keys(example.context.existing[0]), ["ref", "title", "state", "files"]);
  assert.deepEqual(Object.keys(example.tasks[0]),
    ["id", "title", "what", "checks", "blockedBy", "files", "milestone", "priority", "size", "complexity"]);
  assert.deepEqual(Object.keys(example.review[0]), ["pass", "task", "note"]);
  for (const s of ["`live`", "`planned`", "`in-flight`", "`queued`"]) assert.ok(pass(0).includes(s), `pass 0 keeps state ${s}`);
  assert.match(pass(0), /Check the library first \(`AGENTS\.md` rule 2\)/);
  for (const rule of ["a cycle, an unknown id", "an orphan (no links)"]) assert.ok(pass(2).includes(rule), `pass 2 keeps ${rule}`);
  for (const rule of ["`serialize`", "`blockedBy`", "`AGENTS.md`"]) assert.ok(pass(3).includes(rule), `pass 3 keeps ${rule}`);
  for (const rule of ["no milestone 1", "a later milestone", "size 1,000 or more", "complexity over 7", "over 700 lines", "`routing`"]) {
    assert.ok(pass(4).includes(rule), `pass 4 keeps ${rule}`);
  }
  for (const rule of ["steps 4 to 12 above", "\"Blocks start\" lines both ways", "Modules line", "Keep the plan file"]) {
    assert.ok(pass(6).includes(rule), `pass 6 keeps ${rule}`);
  }
});

test("AC-12282106-1: WHEN findings name passes 4 and 2 THEN the script fails and its loopBack is the earliest, as the reference says", () => {
  const dir = mkdtempSync(join(tmpdir(), "resumeplan-"));
  try {
    const task = { id: "A", title: "A", what: "a", checks: ["WHEN a THEN b"], blockedBy: [], files: ["src/a.ts"],
      milestone: 1, priority: "p0", size: 100, complexity: 2 };
    const plan = (review) => ({ context: { existing: [] }, tasks: [task], review });
    const run = (file) => spawnSync(process.execPath, [new URL(SCRIPT, root).pathname, "--pass", "5", file], { cwd: dir, encoding: "utf8" });
    writeFileSync(join(dir, "found.json"), JSON.stringify(plan([{ pass: 4, task: "A", note: "too big" }, { pass: 2, note: "missing link" }])));
    writeFileSync(join(dir, "clear.json"), JSON.stringify(plan([])));
    const found = run("found.json");
    assert.equal(found.status, 1);
    assert.equal(JSON.parse(found.stdout).loopBack, 2);
    const clear = run("clear.json");
    assert.equal(clear.status, 0, clear.stderr);
    assert.equal(JSON.parse(clear.stdout).loopBack, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
