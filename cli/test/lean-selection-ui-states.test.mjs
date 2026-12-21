// #3300 slice 1: a returning worker who already loaded the build entry decides what a failed details panel needs while
// its sibling notes list stays healthy. scripts/lean/examples/selection-ui-states/ finds the answer in
// build/references/app-conventions.md by its "## 6. Loading, empty and error states that look finished" heading, prices
// one synthetic bounded Read of it with scripts/lean/read-lines.mjs (unchanged), and keeps the whole file as the
// control, on both skill mirrors. Synthetic markers only: no session log, no model call.
// No line number or byte total is hard-coded here: each is measured from the current files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { readLines } from "../../scripts/lean/read-lines.mjs";
import { EXAMPLE, passage, replay, syntheticRead } from "../../scripts/lean/examples/selection-ui-states/replay.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/examples/selection-ui-states/replay.mjs");
const REL = "build/references/app-conventions.md";
const TREES = [".agents/skills", ".claude/skills"];
const HEADING = "## 6. Loading, empty and error states that look finished";
const source = (tree) => readFileSync(join(REPO, tree, REL), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
const rowOf = (text, label) => text.split(/\r?\n/).find((l) => l.startsWith(`| ${label}`)) ?? "";

/** The states rule found independently of replay.mjs: from its heading to the next "## " heading, trimmed. */
function expectedPassage(text) {
  const m = text.match(/^## 6\. Loading, empty and error states that look finished\r?\n[\s\S]*?(?=^## |(?![\s\S]))/m);
  assert.ok(m, `app-conventions.md has a ${HEADING} section`);
  return m[0].replace(/(\r?\n)(?:[ \t]*\r?\n)+$/, "$1");
}

test("AC-3300-1: the example names the task, answer, source and a repeatable command, with synthetic markers only", () => {
  for (const key of ["task", "answer", "source", "command", "decision", "recovery"]) assert.ok(EXAMPLE[key], `example.json has ${key}`);
  assert.equal(EXAMPLE.source, `.agents/skills/${REL}`);
  assert.deepEqual(EXAMPLE.mirrors, TREES);
  assert.equal(EXAMPLE.passage.start, HEADING);
  assert.match(EXAMPLE.task, /healthy notes list/);
  assert.match(EXAMPLE.task, /details panel whose request failed/);
  assert.match(EXAMPLE.kind, /replay estimate/);
  assert.match(EXAMPLE.kind, /never live evidence or a change to required reads/);
  const out = spawnSync(process.execPath, [SCRIPT, "--json"], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(`node ${SCRIPT.slice(REPO.length).replace(/^\//, "")} --json`, EXAMPLE.command);
  const r = JSON.parse(out.stdout);
  assert.deepEqual([r.task, r.answer, r.source, r.command], [EXAMPLE.task, EXAMPLE.answer, EXAMPLE.source, EXAMPLE.command]);
  assert.match(r.label, /Not live evidence/);
  const call = JSON.parse(syntheticRead(".claude/skills", 3, 4)).message.content[0];
  assert.deepEqual([call.type, call.name, call.input.offset, call.input.limit], ["tool_use", "Read", 3, 4]);
  assert.match(call.input.file_path, /^\/synthetic-project\/\.claude\/skills\/build\/references\/app-conventions\.md$/);
});

test("AC-3300-1: the selected passage holds the loading, empty and failure obligations and leaves unrelated rules out", () => {
  for (const tree of TREES) {
    const text = source(tree);
    const p = passage(text);
    assert.equal(p.text, expectedPassage(text), `${tree}: the passage is the whole states rule, by its heading`);
    assert.ok(p.text.startsWith(HEADING), `${tree}: starts at the heading anchor`);
    assert.ok(p.text.includes(EXAMPLE.decision), `${tree}: every dynamic area (each panel) has all three states`);
    for (const s of Object.values(EXAMPLE.states)) assert.ok(rowOf(p.text, s), `${tree}: keeps the ${s} row`);
    for (const c of EXAMPLE.conditions) assert.ok(p.text.includes(c), `${tree}: keeps "${c}"`);
    for (const u of EXAMPLE.unrelated) {
      assert.ok(text.includes(u), `${tree}: "${u}" is still in the full reference (the control)`);
      assert.ok(!p.text.includes(u), `${tree}: the passage leaves out "${u}"`);
    }
    const lines = text.match(/[^\n]*\n|[^\n]+$/g);
    assert.equal(lines.slice(p.offset - 1, p.offset - 1 + p.limit).join(""), p.text);
  }
});

test("AC-3300-1: the passage keeps the recovery action and tells a failed panel from an empty one", () => {
  for (const tree of TREES) {
    const p = passage(source(tree)).text;
    const failed = rowOf(p, EXAMPLE.states.failed);
    const empty = rowOf(p, EXAMPLE.states.empty);
    // The recovery action belongs to the failed state only; an empty panel gets its own primary action instead.
    assert.ok(failed.includes(EXAMPLE.recovery), `${tree}: the error state has a next action`);
    assert.ok(!empty.includes(EXAMPLE.recovery), `${tree}: the empty state is not a failure`);
    assert.match(empty, /why it's empty/, `${tree}: the empty state explains itself`);
    assert.match(empty, /primary action/, `${tree}: the empty state has its own action`);
    assert.doesNotMatch(failed, /why it's empty/, `${tree}: the error state is not an empty state`);
  }
  assert.match(EXAMPLE.answer, /retry, go back, or contact us/);
  assert.match(EXAMPLE.answer, /notes list stays as it is/);
  assert.match(EXAMPLE.answer, /empty detail is not a failure/);
});

test("AC-3300-1: replayed on both mirrors, the bounded Read resolves and costs fewer bytes than the whole file", () => {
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

test("AC-3300-1 control: an unbounded Read of the same file, priced the same way, costs the whole file", () => {
  for (const tree of TREES) {
    const dir = tmp("onrails-selection-ui-states-control-");
    put(dir, "logs/full.jsonl", `${syntheticRead(tree)}\n`);
    const call = JSON.parse(readFileSync(join(dir, "logs/full.jsonl"), "utf8")).message.content[0].input;
    assert.deepEqual(Object.keys(call), ["file_path"]);
    const t = readLines([join(dir, "logs")], join(REPO, tree)).totals;
    assert.deepEqual([t.reads, t.boundedReads, t.unresolved, t.unpriced, t.savedBytes], [1, 0, 0, 0, 0], tree);
    assert.equal(t.selectedBytes, bytes(source(tree)));
  }
});

test("AC-3300-1 catches: a cheaper read that stops at the table loses a required decision, and a missing anchor fails loudly", () => {
  const text = source(TREES[0]);
  const p = passage(text);
  const lines = text.match(/[^\n]*\n|[^\n]+$/g).slice(p.offset - 1, p.offset - 1 + p.limit);
  // Cut before the error row: cheaper, but the recovery action is gone.
  const cut = lines.findIndex((l) => l.startsWith(`| ${EXAMPLE.states.failed}`));
  assert.ok(cut > 0);
  const cheaper = lines.slice(0, cut).join("");
  assert.ok(bytes(cheaper) < bytes(p.text));
  assert.ok(!cheaper.includes(EXAMPLE.recovery), "the cheaper read loses the recovery action");
  // A read one line short loses the closing condition.
  const short = lines.slice(0, -1).join("");
  assert.ok(EXAMPLE.conditions.some((c) => !short.includes(c)), "the last line carries a condition the shorter read misses");
  assert.throws(() => passage(text.replace(HEADING, "## Something else")), /no "## 6\. Loading, empty and error states that look finished" heading/);
});
