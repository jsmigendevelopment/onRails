// #3303 slice 1: a returning worker who already loaded the research entry adds one source to an existing evidence store.
// scripts/lean/examples/selection-source-columns/ finds the answer in research/references/desk-research.md by its
// "## The columns" heading up to the "`claims.csv`, exactly:" anchor, prices one synthetic bounded Read of it with
// scripts/lean/read-lines.mjs (unchanged), and keeps the whole file as the control, on both skill mirrors.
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
import { EXAMPLE, passage, replay, syntheticRead } from "../../scripts/lean/examples/selection-source-columns/replay.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/examples/selection-source-columns/replay.mjs");
const REL = "research/references/desk-research.md";
const TREES = [".agents/skills", ".claude/skills"];
const source = (tree) => readFileSync(join(REPO, tree, REL), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");

/** The sources.csv definitions found independently of replay.mjs: "## The columns" up to the claims.csv line, trimmed. */
function expectedPassage(text) {
  const m = text.match(/^## The columns\r?\n[\s\S]*?(?=^`claims\.csv`, exactly:\r?$)/m);
  assert.ok(m, "desk-research.md has a ## The columns section with a claims.csv anchor");
  assert.doesNotMatch(m[0].slice(3), /^## /m, "the anchor sits inside the same section");
  return m[0].replace(/(\r?\n)(?:[ \t]*\r?\n)+$/, "$1");
}

/** The full list of sources.csv columns, as the reference itself defines it. */
const columnsOf = (text) => text.match(/^`sources\.csv`, exactly:\r?\n\r?\n```\r?\n([^\r\n]+)\r?\n```/m)[1].split(",");

test("AC-3303-1-1: the example names the task, answer, source and a repeatable command, with synthetic markers only", () => {
  for (const key of ["task", "answer", "source", "command", "decision"]) assert.ok(EXAMPLE[key], `example.json has ${key}`);
  assert.equal(EXAMPLE.source, `.agents/skills/${REL}`);
  assert.deepEqual(EXAMPLE.mirrors, TREES);
  assert.match(EXAMPLE.task, /<topic>/);
  assert.match(EXAMPLE.kind, /replay estimate/);
  assert.match(EXAMPLE.kind, /never live evidence or a change to required reads/);
  const carried = JSON.stringify({ task: EXAMPLE.task, answer: EXAMPLE.answer });
  assert.doesNotMatch(carried, /https?:|github\.com|~\/|\/home\/|jsmigen/i);
  const out = spawnSync(process.execPath, [SCRIPT, "--json"], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(`node ${SCRIPT.slice(REPO.length).replace(/^\//, "")} --json`, EXAMPLE.command);
  const r = JSON.parse(out.stdout);
  assert.deepEqual([r.task, r.answer, r.source, r.command], [EXAMPLE.task, EXAMPLE.answer, EXAMPLE.source, EXAMPLE.command]);
  assert.match(r.label, /Not live evidence/);
  const call = JSON.parse(syntheticRead(".agents/skills", 3, 4)).message.content[0];
  assert.deepEqual([call.type, call.name, call.input.offset, call.input.limit], ["tool_use", "Read", 3, 4]);
  assert.match(call.input.file_path, /^\/synthetic-project\/\.agents\/skills\/research\/references\/desk-research\.md$/);
});

test("AC-3303-1-1: the selected passage holds every sources.csv column and its meaning, and leaves unrelated instructions out", () => {
  for (const tree of TREES) {
    const text = source(tree);
    const p = passage(text);
    assert.equal(p.text, expectedPassage(text), `${tree}: the passage runs from the heading to the claims.csv anchor`);
    assert.ok(p.text.startsWith("## The columns"), `${tree}: starts at the heading anchor`);
    assert.ok(p.text.includes(EXAMPLE.decision), `${tree}: holds the column list`);
    // The column list is the reference's own, and the whole line that gives the columns their meanings is in the passage.
    const cols = columnsOf(text);
    assert.equal(cols.join(","), EXAMPLE.decision, `${tree}: the example's column list is the reference's own`);
    const meanings = text.match(/^`id` [^\n]*\n/m)?.[0];
    assert.ok(meanings && p.text.includes(meanings), `${tree}: keeps the whole meanings line`);
    for (const f of EXAMPLE.fields) {
      assert.ok(cols.includes(f.match(/^`([a-z]+)`/)[1]), `${tree}: "${f}" names a sources.csv column`);
      assert.ok(p.text.includes(f), `${tree}: keeps "${f}"`);
    }
    for (const u of EXAMPLE.unrelated) {
      assert.ok(text.includes(u), `${tree}: "${u}" is still in the full reference (the control)`);
      assert.ok(!p.text.includes(u), `${tree}: the passage leaves out "${u}"`);
    }
    const lines = text.match(/[^\n]*\n|[^\n]+$/g);
    assert.equal(lines.slice(p.offset - 1, p.offset - 1 + p.limit).join(""), p.text);
  }
});

test("AC-3303-1-2: replayed on both mirrors, the bounded Read resolves and costs fewer bytes than the whole file", () => {
  const r = replay(TREES.map((t) => join(REPO, t)));
  assert.deepEqual(Object.keys(r.mirrors), TREES);
  for (const tree of TREES) {
    const text = source(tree);
    const want = expectedPassage(text);
    const m = r.mirrors[tree];
    const t = m.report.totals;
    assert.equal(m.report.status, "measured", tree);
    assert.deepEqual(Object.keys(m.report.skills), ["research"], tree);
    assert.deepEqual([t.reads, t.boundedReads, t.unresolved, t.unpriced], [1, 1, 0, 0], `${tree}: one read, resolved and priced`);
    assert.equal(t.selectedBytes, bytes(want), `${tree}: selected bytes are the passage's own bytes`);
    assert.equal(t.fullBytes, bytes(text), `${tree}: the control is the whole current file`);
    assert.equal(t.savedBytes, bytes(text) - bytes(want));
    assert.ok(t.selectedBytes < t.fullBytes, `${tree}: ${t.selectedBytes} B < ${t.fullBytes} B`);
    assert.deepEqual([m.passageBytes, m.fileBytes], [t.selectedBytes, t.fullBytes]);
  }
});

test("AC-3303-1-2 control: an unbounded Read of the same file, priced the same way, costs the whole file", () => {
  for (const tree of TREES) {
    const dir = tmp("onrails-selection-columns-control-");
    put(dir, "logs/full.jsonl", `${syntheticRead(tree)}\n`); // no offset, no limit: a full read
    const call = JSON.parse(readFileSync(join(dir, "logs/full.jsonl"), "utf8")).message.content[0].input;
    assert.deepEqual(Object.keys(call), ["file_path"]);
    const t = readLines([join(dir, "logs")], join(REPO, tree)).totals;
    assert.deepEqual([t.reads, t.boundedReads, t.unresolved, t.unpriced, t.savedBytes], [1, 0, 0, 0, 0], tree);
    assert.equal(t.selectedBytes, bytes(source(tree)));
  }
});

test("AC-3303-1-1 catches: a read that stops one line early loses a field meaning, and a missing anchor fails loudly", () => {
  const text = source(TREES[0]);
  const p = passage(text);
  const lines = text.match(/[^\n]*\n|[^\n]+$/g);
  const short = lines.slice(p.offset - 1, p.offset - 2 + p.limit).join("");
  assert.ok(EXAMPLE.fields.some((f) => !short.includes(f)), "the last line carries a meaning the shorter read misses");
  assert.throws(() => passage(text.replace(/^## The columns$/m, "## Something else")), /no "## The columns" heading/);
  assert.throws(() => passage(text.replace(/^`claims\.csv`, exactly:$/m, "claims")), /no "`claims\.csv`, exactly:" line/);
});
