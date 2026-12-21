// #3300 slice 3: a returning worker who already loaded the build entry finds a catch block that handles a documented
// error but logs an unexpected one and carries on. scripts/lean/examples/selection-error-flow/ finds the answer in
// build/references/code-style.md by its "### 11. No swallowed errors" heading, prices one synthetic bounded Read of it
// with scripts/lean/read-lines.mjs (unchanged), and keeps the whole file as the control, on both skill mirrors.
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
import { EXAMPLE, passage, replay, syntheticRead } from "../../scripts/lean/examples/selection-error-flow/replay.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/examples/selection-error-flow/replay.mjs");
const REL = "build/references/code-style.md";
const TREES = [".agents/skills", ".claude/skills"];
const source = (tree) => readFileSync(join(REPO, tree, REL), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
const splitAll = (text) => text.match(/[^\n]*\n|[^\n]+$/g);

/** The error rule found independently of replay.mjs: from its heading to the next "## " or "### " heading, trimmed. */
function expectedPassage(text) {
  const m = text.match(/^### 11\. No swallowed errors\r?\n[\s\S]*?(?=^#{2,3} |(?![\s\S]))/m);
  assert.ok(m, "code-style.md has a ### 11. No swallowed errors section");
  return m[0].replace(/(\r?\n)(?:[ \t]*\r?\n)+$/, "$1");
}

test("AC-3300-3: the example names the task, answer, source and a repeatable command, with synthetic markers only", () => {
  for (const key of ["task", "answer", "source", "command", "decision"]) assert.ok(EXAMPLE[key], `example.json has ${key}`);
  assert.equal(EXAMPLE.source, `.agents/skills/${REL}`);
  assert.deepEqual(EXAMPLE.mirrors, TREES);
  assert.match(EXAMPLE.task, /documented not-found error/);
  assert.match(EXAMPLE.task, /unexpected failure/);
  assert.match(EXAMPLE.kind, /never live evidence or a change to required reads/);
  const out = spawnSync(process.execPath, [SCRIPT, "--json"], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(`node ${SCRIPT.slice(REPO.length).replace(/^\//, "")} --json`, EXAMPLE.command);
  const r = JSON.parse(out.stdout);
  assert.deepEqual([r.task, r.answer, r.source, r.command], [EXAMPLE.task, EXAMPLE.answer, EXAMPLE.source, EXAMPLE.command]);
  assert.match(r.label, /Not live evidence/);
  const call = JSON.parse(syntheticRead(".agents/skills", 3, 4)).message.content[0];
  assert.deepEqual([call.type, call.name, call.input.offset, call.input.limit], ["tool_use", "Read", 3, 4]);
  assert.match(call.input.file_path, /^\/synthetic-project\/\.agents\/skills\/build\/references\/code-style\.md$/);
});

test("AC-3300-3: the selected passage holds the rule, its allowed exception and the required response, and nothing unrelated", () => {
  for (const tree of TREES) {
    const text = source(tree);
    const p = passage(text);
    assert.equal(p.text, expectedPassage(text), `${tree}: the passage is the whole error rule, by its heading`);
    assert.ok(p.text.startsWith(EXAMPLE.passage.start), `${tree}: starts at the heading anchor`);
    assert.ok(p.text.includes(EXAMPLE.decision), `${tree}: holds the decision`);
    for (const c of EXAMPLE.conditions) assert.ok(p.text.includes(c), `${tree}: keeps "${c}"`);
    for (const u of EXAMPLE.unrelated) {
      assert.ok(text.includes(u), `${tree}: "${u}" is still in the full reference (the control)`);
      assert.ok(!p.text.includes(u), `${tree}: the passage leaves out "${u}"`);
    }
    assert.equal(splitAll(text).slice(p.offset - 1, p.offset - 1 + p.limit).join(""), p.text);
  }
});

test("AC-3300-3: one catch block, two outcomes: the documented error is handled, the unexpected one is wrapped and passed on", () => {
  const { documented, unexpected, forbidden } = EXAMPLE.flow;
  for (const tree of TREES) {
    const p = passage(source(tree)).text;
    for (const s of [documented, unexpected, forbidden]) assert.ok(p.includes(s), `${tree}: keeps "${s}"`);
    // The allowed exception and the required response are alternatives in one sentence, after the prohibition.
    const sentences = p.split(/(?<=\.)\s+/);
    const choice = sentences.findIndex((s) => s.includes(documented) && s.includes(unexpected));
    const ban = sentences.findIndex((s) => s.includes(EXAMPLE.decision.split(",")[0]));
    assert.ok(ban >= 0 && choice > ban, `${tree}: "handle it, or wrap and pass on" follows the prohibition`);
  }
  // The answer maps each case in the catch block to its outcome, and keeps the required reporting action visible.
  assert.match(EXAMPLE.answer, /handle it, as the documented not-found case does/);
  assert.match(EXAMPLE.answer, /unexpected failure: wrap it in the project's one error shape and pass it on/);
  assert.match(EXAMPLE.answer, /never re-throw it as a generic error that loses its code/);
});

test("AC-3300-3: replayed on both mirrors, the bounded Read resolves and costs fewer bytes than the whole file", () => {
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

test("AC-3300-3 control: an unbounded Read of the same file, priced the same way, costs the whole file", () => {
  for (const tree of TREES) {
    const dir = tmp("onrails-selection-error-flow-control-");
    put(dir, "logs/full.jsonl", `${syntheticRead(tree)}\n`); // no offset, no limit: a full read
    const call = JSON.parse(readFileSync(join(dir, "logs/full.jsonl"), "utf8")).message.content[0].input;
    assert.deepEqual(Object.keys(call), ["file_path"]);
    const t = readLines([join(dir, "logs")], join(REPO, tree)).totals;
    assert.deepEqual([t.reads, t.boundedReads, t.unresolved, t.unpriced, t.savedBytes], [1, 0, 0, 0, 0], tree);
    assert.equal(t.selectedBytes, bytes(source(tree)));
  }
});

test("AC-3300-3 catches: cheaper selections lose a required decision, and a missing anchor fails loudly", () => {
  const text = source(TREES[0]);
  const p = passage(text);
  const lines = splitAll(text);
  // Stopping one line early drops a condition.
  const short = lines.slice(p.offset - 1, p.offset - 2 + p.limit).join("");
  assert.ok(EXAMPLE.conditions.some((c) => !short.includes(c)), "the last line carries a condition the shorter read misses");
  // The lint table's catch row is a cheaper hit for "catch", but it holds neither the exception nor the required response.
  const lintRow = lines.find((l) => l.includes(EXAMPLE.cheaperMiss));
  assert.ok(lintRow && bytes(lintRow) < bytes(p.text), "the lint row is a cheaper selection");
  assert.ok(!lintRow.includes(EXAMPLE.flow.documented) && !lintRow.includes(EXAMPLE.flow.unexpected), "and loses the decision");
  assert.throws(() => passage(text.replace(/^### 11\. No swallowed errors$/m, "### Something else")), /no "### 11\. No swallowed errors" heading/);
});
