// #3299 slice 3: a returning worker who already loaded the build entry decides what to replace in a test of a function
// that calls an outside service and internal business logic. scripts/lean/examples/selection-test-double/ finds the
// answer in build/references/testing.md by its "## 4. Mock only at the edges" heading, prices one synthetic bounded Read
// of it with scripts/lean/read-lines.mjs (unchanged), and keeps the whole file as the control, on both skill mirrors.
// Synthetic markers only: no session log, no model call.
// No line number or byte total is hard-coded here: each is measured from the current files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { readLines } from "../../scripts/lean/read-lines.mjs";
import { EXAMPLE, passage, replay, syntheticRead } from "../../scripts/lean/examples/selection-test-double/replay.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/examples/selection-test-double/replay.mjs");
const REL = "build/references/testing.md";
const TREES = [".agents/skills", ".claude/skills"];
const source = (tree) => readFileSync(join(REPO, tree, REL), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");

/** The mock rule found independently of replay.mjs: from its heading to the next "## " heading, trimmed. */
function expectedPassage(text) {
  const m = text.match(/^## 4\. Mock only at the edges\r?\n[\s\S]*?(?=^## |(?![\s\S]))/m);
  assert.ok(m, "testing.md has a ## 4. Mock only at the edges section");
  return m[0].replace(/(\r?\n)(?:[ \t]*\r?\n)+$/, "$1");
}

test("AC-3299-3-1: the example names the task, answer, source and a repeatable command, with synthetic markers only", () => {
  for (const key of ["task", "answer", "source", "command", "decision"]) assert.ok(EXAMPLE[key], `example.json has ${key}`);
  assert.equal(EXAMPLE.source, `.agents/skills/${REL}`);
  assert.deepEqual(EXAMPLE.mirrors, TREES);
  assert.match(EXAMPLE.task, /outside .*API/);
  assert.match(EXAMPLE.task, /business rules/);
  assert.match(EXAMPLE.kind, /replay estimate/);
  assert.match(EXAMPLE.kind, /never live evidence or a change to required reads/);
  const out = spawnSync(process.execPath, [SCRIPT, "--json"], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(`node ${SCRIPT.slice(REPO.length).replace(/^\//, "")} --json`, EXAMPLE.command);
  const r = JSON.parse(out.stdout);
  assert.deepEqual([r.task, r.answer, r.source, r.command], [EXAMPLE.task, EXAMPLE.answer, EXAMPLE.source, EXAMPLE.command]);
  assert.match(r.label, /Not live evidence/);
  // The synthetic Read is a structured tool_use under a synthetic project path.
  const call = JSON.parse(syntheticRead(".agents/skills", 3, 4)).message.content[0];
  assert.deepEqual([call.type, call.name, call.input.offset, call.input.limit], ["tool_use", "Read", 3, 4]);
  assert.match(call.input.file_path, /^\/synthetic-project\/\.agents\/skills\/build\/references\/testing\.md$/);
});

test("AC-3299-3-1: the selected passage holds the mock boundary and leaves unrelated instructions out", () => {
  for (const tree of TREES) {
    const text = source(tree);
    const p = passage(text);
    assert.equal(p.text, expectedPassage(text), `${tree}: the passage is the whole mock rule, by its heading`);
    assert.ok(p.text.startsWith(EXAMPLE.passage.start), `${tree}: starts at the heading anchor`);
    assert.ok(p.text.includes(EXAMPLE.decision), `${tree}: holds the decision`);
    for (const c of EXAMPLE.conditions) assert.ok(p.text.includes(c), `${tree}: keeps "${c}"`);
    for (const u of EXAMPLE.unrelated) {
      assert.ok(text.includes(u), `${tree}: "${u}" is still in the full reference (the control)`);
      assert.ok(!p.text.includes(u), `${tree}: the passage leaves out "${u}"`);
    }
    // The bounds are the passage's own lines in the current file.
    const lines = text.match(/[^\n]*\n|[^\n]+$/g);
    assert.equal(lines.slice(p.offset - 1, p.offset - 1 + p.limit).join(""), p.text);
  }
});

test("AC-3299-3-2: the passage keeps the outside service and the business logic apart: one is replaced, one runs", () => {
  for (const tree of TREES) {
    const p = passage(source(tree)).text;
    const { replace, keep } = EXAMPLE.boundary;
    assert.ok(p.includes(replace), `${tree}: names the outside service as an edge`);
    assert.ok(p.includes(keep), `${tree}: forbids mocking the module's own logic`);
    // The two sit in different sentences: the edge list and the prohibition are not one rule.
    const sentences = p.split(/(?<=\.)\s+/);
    const edge = sentences.findIndex((s) => s.includes(replace));
    const own = sentences.findIndex((s) => s.includes(keep));
    assert.ok(edge >= 0 && own >= 0 && edge !== own, `${tree}: the edge and the prohibition are separate statements`);
    // The answer carries both sides of the boundary.
    assert.match(EXAMPLE.answer, /outside API/);
    assert.match(EXAMPLE.answer, /never mock your own services or helpers/);
  }
});

test("AC-3299-3-2: replayed on both mirrors, the bounded Read resolves and costs fewer bytes than the whole file", () => {
  const r = replay(TREES.map((t) => join(REPO, t)));
  assert.deepEqual(Object.keys(r.mirrors), TREES);
  for (const tree of TREES) {
    const text = source(tree);
    const want = expectedPassage(text);
    const m = r.mirrors[tree];
    const t = m.report.totals;
    assert.equal(m.report.status, "measured", tree);
    assert.deepEqual(Object.keys(m.report.skills), ["build"], tree);
    assert.deepEqual([t.reads, t.boundedReads, t.unresolved, t.unpriced], [1, 1, 0, 0], `${tree}: one read, resolved and priced`);
    assert.equal(t.selectedBytes, bytes(want), `${tree}: selected bytes are the passage's own bytes`);
    assert.equal(t.fullBytes, bytes(text), `${tree}: the control is the whole current file`);
    assert.equal(t.savedBytes, bytes(text) - bytes(want));
    assert.ok(t.selectedBytes < t.fullBytes, `${tree}: ${t.selectedBytes} B < ${t.fullBytes} B`);
    assert.deepEqual([m.passageBytes, m.fileBytes], [t.selectedBytes, t.fullBytes]);
  }
});

test("AC-3299-3-2 control: an unbounded Read of the same file, priced the same way, costs the whole file", () => {
  for (const tree of TREES) {
    const dir = tmp("onrails-selection-test-double-control-");
    put(dir, "logs/full.jsonl", `${syntheticRead(tree)}\n`); // no offset, no limit: a full read
    const call = JSON.parse(readFileSync(join(dir, "logs/full.jsonl"), "utf8")).message.content[0].input;
    assert.deepEqual(Object.keys(call), ["file_path"]);
    const t = readLines([join(dir, "logs")], join(REPO, tree)).totals;
    assert.deepEqual([t.reads, t.boundedReads, t.unresolved, t.unpriced, t.savedBytes], [1, 0, 0, 0, 0], tree);
    assert.equal(t.selectedBytes, bytes(source(tree)));
  }
});

test("AC-3299-3-1 catches: a read that stops one line early loses a condition, and a missing anchor fails loudly", () => {
  const text = source(TREES[0]);
  const p = passage(text);
  const lines = text.match(/[^\n]*\n|[^\n]+$/g);
  const short = lines.slice(p.offset - 1, p.offset - 2 + p.limit).join("");
  assert.ok(EXAMPLE.conditions.some((c) => !short.includes(c)), "the last line carries a condition the shorter read misses");
  assert.throws(() => passage(text.replace(/^## 4\. Mock only at the edges$/m, "## Something else")), /no "## 4\. Mock only at the edges" heading/);
});
