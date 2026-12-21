// #3302 slice 5: a returning worker who already loaded the entry checks whether a decision cited before the session
// resumed still covers the task. scripts/lean/examples/selection-return-decision/ finds the answer in
// ask/references/agent-rules.md by its "## Standing decisions" heading, prices one synthetic bounded Read of it with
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
import { EXAMPLE, passage, replay, syntheticRead } from "../../scripts/lean/examples/selection-return-decision/replay.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/examples/selection-return-decision/replay.mjs");
const REL = "ask/references/agent-rules.md";
const TREES = [".agents/skills", ".claude/skills"];
const source = (tree) => readFileSync(join(REPO, tree, REL), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");

/** The standing-decisions rule found independently of replay.mjs: from its heading to the next "## " heading, trimmed. */
function expectedPassage(text) {
  const m = text.match(/^## Standing decisions\r?\n[\s\S]*?(?=^## |(?![\s\S]))/m);
  assert.ok(m, "agent-rules.md has a ## Standing decisions section");
  return m[0].replace(/(\r?\n)(?:[ \t]*\r?\n)+$/, "$1");
}

/** Applies the passage's checks to a cited row; every rule it uses must be in the selected text. */
function covers(p, row) {
  const { current, origin, scope, main } = EXAMPLE.checks;
  for (const rule of [EXAMPLE.decision, current, origin, scope, main]) assert.ok(p.includes(rule), `the passage keeps "${rule}"`);
  if (row.replacedBy) return "ask: a replaced row lifts nothing";
  if (row.originator !== "person") return "ask: only a person row lifts a gate";
  if (!row.names.includes(row.gate)) return "ask: the row does not name this gate";
  if (!row.onMain) return "ask: read it on main first";
  if (row.alwaysStop) return "owner: no row lifts an always-stop item";
  return "act: Covered by decision";
}

test("AC-3302-5: the example names the task, answer, source and a repeatable command, with synthetic markers only", () => {
  for (const key of ["task", "answer", "source", "command", "decision"]) assert.ok(EXAMPLE[key], `example.json has ${key}`);
  assert.equal(EXAMPLE.source, `.agents/skills/${REL}`);
  assert.deepEqual(EXAMPLE.mirrors, TREES);
  assert.match(EXAMPLE.task, /session resumes/);
  assert.match(EXAMPLE.kind, /never live evidence or a change to required reads/);
  const out = spawnSync(process.execPath, [SCRIPT, "--json"], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(`node ${SCRIPT.slice(REPO.length).replace(/^\//, "")} --json`, EXAMPLE.command);
  const r = JSON.parse(out.stdout);
  assert.deepEqual([r.task, r.answer, r.source, r.command], [EXAMPLE.task, EXAMPLE.answer, EXAMPLE.source, EXAMPLE.command]);
  assert.match(r.label, /Not live evidence/);
  const call = JSON.parse(syntheticRead(".claude/skills", 3, 4)).message.content[0];
  assert.deepEqual([call.type, call.name, call.input.offset, call.input.limit], ["tool_use", "Read", 3, 4]);
  assert.match(call.input.file_path, /^\/synthetic-project\/\.claude\/skills\/ask\/references\/agent-rules\.md$/);
});

test("AC-3302-5: the passage keeps the origin, scope and main checks and the owner-only exceptions, nothing unrelated", () => {
  for (const tree of TREES) {
    const text = source(tree);
    const p = passage(text);
    assert.equal(p.text, expectedPassage(text), `${tree}: the passage is the whole rule, by its heading`);
    assert.ok(p.text.startsWith(EXAMPLE.passage.start), `${tree}: starts at the heading anchor`);
    for (const c of [EXAMPLE.decision, ...Object.values(EXAMPLE.checks), ...EXAMPLE.owner]) assert.ok(p.text.includes(c), `${tree}: keeps "${c}"`);
    for (const u of EXAMPLE.unrelated) {
      assert.ok(text.includes(u), `${tree}: "${u}" is still in the full reference (the control)`);
      assert.ok(!p.text.includes(u), `${tree}: the passage leaves out "${u}"`);
    }
    const lines = text.match(/[^\n]*\n|[^\n]+$/g);
    assert.equal(lines.slice(p.offset - 1, p.offset - 1 + p.limit).join(""), p.text);
  }
});

test("AC-3302-5: a current decision in scope covers the task; an earlier answer for another release does not", () => {
  const p = passage(source(TREES[0])).text;
  const gate = "merge release 2 without review";
  const current = { originator: "person", gate, names: [gate], onMain: true };
  assert.equal(covers(p, current), "act: Covered by decision", EXAMPLE.cases.covered);
  // The earlier answer was for release 1: since replaced, and it never named the release 2 gate.
  const earlier = { originator: "person", gate, names: ["merge release 1 without review"], onMain: true };
  assert.equal(covers(p, { ...earlier, replacedBy: "a later row" }), "ask: a replaced row lifts nothing", EXAMPLE.cases.notCovered);
  assert.equal(covers(p, earlier), "ask: the row does not name this gate", EXAMPLE.cases.notCovered);
  assert.equal(covers(p, { ...current, originator: "AI pick, not reviewed" }), "ask: only a person row lifts a gate");
  assert.equal(covers(p, { ...current, onMain: false }), "ask: read it on main first");
  // Owner-only exception: even a current in-scope row leaves an always-stop item to the owner.
  assert.equal(covers(p, { ...current, alwaysStop: true }), "owner: no row lifts an always-stop item");
  assert.ok(p.includes(EXAMPLE.owner[1]));
  assert.match(EXAMPLE.answer, /lifts nothing: ask/);
  assert.match(EXAMPLE.answer, /always-stop item/);
});

test("AC-3302-5: replayed on both mirrors, the bounded Read resolves and costs fewer bytes than the whole file", () => {
  const r = replay(TREES.map((t) => join(REPO, t)));
  assert.deepEqual(Object.keys(r.mirrors), TREES);
  for (const tree of TREES) {
    const text = source(tree);
    const want = expectedPassage(text);
    const m = r.mirrors[tree];
    const t = m.report.totals;
    assert.equal(m.report.status, "measured", tree);
    assert.deepEqual(Object.keys(m.report.skills), ["ask"], tree);
    assert.deepEqual([t.reads, t.boundedReads, t.unresolved, t.unpriced], [1, 1, 0, 0], `${tree}: one read, resolved and priced`);
    assert.equal(t.selectedBytes, bytes(want), `${tree}: selected bytes are the passage's own bytes`);
    assert.equal(t.fullBytes, bytes(text), `${tree}: the control is the whole current file`);
    assert.equal(t.savedBytes, bytes(text) - bytes(want));
    assert.ok(t.selectedBytes < t.fullBytes, `${tree}: ${t.selectedBytes} B < ${t.fullBytes} B`);
    assert.deepEqual([m.passageBytes, m.fileBytes], [t.selectedBytes, t.fullBytes]);
  }
});

test("AC-3302-5 control: an unbounded Read of the same file, priced the same way, costs the whole file", () => {
  for (const tree of TREES) {
    const dir = tmp("onrails-selection-return-decision-control-");
    put(dir, "logs/full.jsonl", `${syntheticRead(tree)}\n`);
    const call = JSON.parse(readFileSync(join(dir, "logs/full.jsonl"), "utf8")).message.content[0].input;
    assert.deepEqual(Object.keys(call), ["file_path"]);
    const t = readLines([join(dir, "logs")], join(REPO, tree)).totals;
    assert.deepEqual([t.reads, t.boundedReads, t.unresolved, t.unpriced, t.savedBytes], [1, 0, 0, 0, 0], tree);
    assert.equal(t.selectedBytes, bytes(source(tree)));
  }
});

test("AC-3302-5 catches: a cheaper read that stops before the exceptions loses an owner-only rule; a missing anchor fails", () => {
  const text = source(TREES[0]);
  const p = passage(text);
  const cut = p.text.slice(0, p.text.indexOf(EXAMPLE.owner[0]));
  assert.ok(bytes(cut) < bytes(p.text));
  assert.ok(EXAMPLE.owner.every((o) => !cut.includes(o)), "the shorter read drops the owner-only exceptions");
  assert.throws(() => covers(cut.slice(0, cut.indexOf(EXAMPLE.checks.main)), { originator: "person", gate: "g", names: ["g"], onMain: true }));
  assert.throws(() => passage(text.replace(/^## Standing decisions$/m, "## Something else")), /no "## Standing decisions" heading/);
});
