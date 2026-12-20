// #3299 slice 1: a returning worker who already loaded the build entry fixes a regression that already has a
// reproducible failing case, and must find when to record red and when implementation may begin.
// scripts/lean/examples/selection-red-cycle/ finds the answer in build/references/testing.md by its
// "## The step 5 cycle" heading, prices one synthetic bounded Read of it with scripts/lean/read-lines.mjs (unchanged),
// and keeps the whole file as the control, on both skill mirrors. Synthetic markers only: no session log, no model call.
// No line number or byte total is hard-coded here: each is measured from the current files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { readLines } from "../../scripts/lean/read-lines.mjs";
import { EXAMPLE, passage, replay, syntheticRead } from "../../scripts/lean/examples/selection-red-cycle/replay.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/examples/selection-red-cycle/replay.mjs");
const REL = "build/references/testing.md";
const TREES = [".agents/skills", ".claude/skills"];
const source = (tree) => readFileSync(join(REPO, tree, REL), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");

/** The cycle found independently of replay.mjs: from its heading to the next "## " heading, trimmed. */
function expectedPassage(text) {
  const m = text.match(/^## The step 5 cycle\r?\n[\s\S]*?(?=^## |(?![\s\S]))/m);
  assert.ok(m, "testing.md has a ## The step 5 cycle section");
  return m[0].replace(/(\r?\n)(?:[ \t]*\r?\n)+$/, "$1");
}

test("AC-3299-1-1: the example names the task, answer, source and a repeatable command, with synthetic markers only", () => {
  for (const key of ["task", "answer", "source", "command", "red", "green", "stop"]) assert.ok(EXAMPLE[key], `example.json has ${key}`);
  assert.equal(EXAMPLE.source, `.agents/skills/${REL}`);
  assert.deepEqual(EXAMPLE.mirrors, TREES);
  assert.match(EXAMPLE.task, /regression/);
  assert.match(EXAMPLE.task, /reproducible failing case/);
  assert.match(EXAMPLE.task, /record red/);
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

test("AC-3299-1-1: the selected passage says when red is recorded and when code may start, with its stop rule", () => {
  for (const tree of TREES) {
    const text = source(tree);
    const p = passage(text);
    assert.equal(p.text, expectedPassage(text), `${tree}: the passage is the whole cycle, by its heading`);
    assert.ok(p.text.startsWith(EXAMPLE.passage.start), `${tree}: starts at the heading anchor`);
    for (const k of ["red", "green", "stop"]) assert.ok(p.text.includes(EXAMPLE[k]), `${tree}: holds the ${k} rule`);
    for (const c of EXAMPLE.conditions) assert.ok(p.text.includes(c), `${tree}: keeps "${c}"`);
    // Red comes before green, and the stop rule names the reproducer as the red test.
    assert.ok(p.text.indexOf(EXAMPLE.red) < p.text.indexOf(EXAMPLE.green), `${tree}: red is recorded before any code`);
    assert.match(EXAMPLE.stop, /turn the reproducer into the red test/);
    for (const u of EXAMPLE.unrelated) {
      assert.ok(text.includes(u), `${tree}: "${u}" is still in the full reference (the control)`);
      assert.ok(!p.text.includes(u), `${tree}: the passage leaves out "${u}"`);
    }
    // The bounds are the passage's own lines in the current file.
    const lines = text.match(/[^\n]*\n|[^\n]+$/g);
    assert.equal(lines.slice(p.offset - 1, p.offset - 1 + p.limit).join(""), p.text);
  }
});

test("AC-3299-1-2: the passage keeps core logic and a routine change apart: small steps for one, bigger steps for the other", () => {
  for (const tree of TREES) {
    const p = passage(source(tree)).text;
    const { core, routine } = EXAMPLE.split;
    assert.ok(p.includes(core), `${tree}: bugs and core logic take small steps`);
    assert.ok(p.includes(routine), `${tree}: routine changes take bigger steps, test still first`);
    // The two sit in different sentences: the strict rule and the routine allowance are not one statement.
    const sentences = p.split(/(?<=\.)\s+/);
    const strict = sentences.findIndex((s) => s.includes("small steps, one small test per cycle"));
    const loose = sentences.findIndex((s) => s.includes("bigger steps are fine"));
    assert.ok(strict >= 0 && loose >= 0 && strict !== loose, `${tree}: the strict rule and the routine allowance are separate statements`);
    // The answer carries both sides, and treats the regression as the strict case.
    assert.match(EXAMPLE.answer, /A bug is handled like core logic/);
    assert.match(EXAMPLE.answer, /routine changes such as wiring, a simple screen or config/);
  }
});

test("AC-3299-1-2: replayed on both mirrors, the bounded Read resolves and costs fewer bytes than the whole file", () => {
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

test("AC-3299-1-2 control: an unbounded Read of the same file, priced the same way, costs the whole file", () => {
  for (const tree of TREES) {
    const dir = tmp("onrails-selection-red-cycle-control-");
    put(dir, "logs/full.jsonl", `${syntheticRead(tree)}\n`); // no offset, no limit: a full read
    const call = JSON.parse(readFileSync(join(dir, "logs/full.jsonl"), "utf8")).message.content[0].input;
    assert.deepEqual(Object.keys(call), ["file_path"]);
    const t = readLines([join(dir, "logs")], join(REPO, tree)).totals;
    assert.deepEqual([t.reads, t.boundedReads, t.unresolved, t.unpriced, t.savedBytes], [1, 0, 0, 0, 0], tree);
    assert.equal(t.selectedBytes, bytes(source(tree)));
  }
});

test("AC-3299-1-1 catches: a read that stops one line early loses the stop rule, and a missing anchor fails loudly", () => {
  const text = source(TREES[0]);
  const p = passage(text);
  const lines = text.match(/[^\n]*\n|[^\n]+$/g);
  const short = lines.slice(p.offset - 1, p.offset - 2 + p.limit).join("");
  assert.ok(!short.includes(EXAMPLE.stop), "the last line carries the stop rule the shorter read misses");
  assert.throws(() => passage(text.replace(/^## The step 5 cycle$/m, "## Something else")), /no "## The step 5 cycle" heading/);
});
