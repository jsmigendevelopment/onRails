import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3894 slice 1: returning from a review finding to the pass that owns it reads issues/references/planning-passes.md
// whole, on either host. The shorter file keeps every plan field, every pass number, the earliest-rerun rule and the
// exit needed to file, and both host copies stay identical.
const SOURCE = ".agents/skills/issues/references/planning-passes.md";
const COPY = ".claude/skills/issues/references/planning-passes.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The file's UTF-8 bytes on aimain ca1dc10d, the same on both hosts. The task reads no other file.
const BEFORE_BYTES = 3284;

const text = read(SOURCE);
const inOrder = (lines, where) => {
  let at = 0;
  for (const s of lines) {
    const i = text.indexOf(s, at);
    assert.ok(i >= 0, `${where} keeps, in order: ${s}`);
    at = i + s.length;
  }
};

test("AC-12282106-1: WHEN the return to a pass is repeated on both hosts THEN it reads fewer bytes from identical copies", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  for (const p of [SOURCE, COPY]) {
    const bytes = Buffer.byteLength(read(p), "utf8");
    assert.ok(bytes < BEFORE_BYTES, `${p} is ${bytes} B, under ${BEFORE_BYTES} B`);
  }
});

test("AC-12282106-1: WHEN review reports two different passes THEN the passage names the earliest rerun and the exit needed to file", () => {
  inOrder([
    "node .agents/skills/issues/scripts/plan-passes.mjs --pass <1-5> plan.json",
    "Exit 0: go to the next pass.",
    "Exit 1: fix each error in the pass that owns it, then run it again.",
    "Exit 2: the command or the file is wrong.",
  ], "the command and its exits");
  inOrder([
    "**5. Review.**",
    "writes each finding to `review` with the pass that owns it.",
    "Any finding fails the check, and `loopBack` names the earliest pass to rerun.",
    "Clear `review` once the passes are fixed.",
    "**6. File.** Once pass 5 exits 0, write each task as an issue",
  ], "the review and file passes");
});

test("AC-12282106-1: WHEN the file is shortened THEN every plan field and pass number stays", () => {
  const fields = ["context", "existing", "ref", "title", "state", "files", "tasks", "id", "what", "checks", "blockedBy",
    "milestone", "priority", "size", "complexity", "review", "pass", "task", "note"];
  const json = text.slice(text.indexOf("```json"), text.indexOf("```", text.indexOf("```json") + 7));
  for (const f of fields) assert.ok(json.includes(`"${f}"`), `the plan file keeps the field ${f}`);
  inOrder(["**0. Context.**", "**1. What.**", "**2. Dependencies.**", "**3. Files and overlap.**",
    "**4. Milestones and priority.**", "**5. Review.**", "**6. File.**"], "the passes");
  for (const s of ["# Planning in passes", "## The plan file", "## The passes", "(#3230)", "`AGENTS.md` rule 2",
    "`serialize`", "`routing`", "\"Blocks start\" lines both ways", "a complexity over 7", "warns over 700 lines"]) {
    assert.ok(text.includes(s), `planning-passes.md still names ${s}`);
  }
});
