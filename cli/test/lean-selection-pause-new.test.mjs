// #3302 slice 1: a returning worker who already loaded the entry has a job running, and the person's message is about
// starting another. scripts/lean/examples/selection-pause-new/ finds the answer in ask/SKILL.md by its
// "## A running job" heading, prices one synthetic bounded Read of it with scripts/lean/read-lines.mjs (unchanged), and
// keeps the whole file as the control, on both skill mirrors. Synthetic markers only: no session log, no model call.
// No line number or byte total is hard-coded here: each is measured from the current files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { readLines } from "../../scripts/lean/read-lines.mjs";
import { EXAMPLE, passage, replay, syntheticRead } from "../../scripts/lean/examples/selection-pause-new/replay.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/examples/selection-pause-new/replay.mjs");
const REL = "ask/SKILL.md";
const TREES = [".agents/skills", ".claude/skills"];
const source = (tree) => readFileSync(join(REPO, tree, REL), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
const bullet = (p, key) => p.split(/\n(?=- \*\*)/).find((b) => b.includes(EXAMPLE.contrast[key]));

/** The running-job rule found independently of replay.mjs: from its heading to the next "## " heading, trimmed. */
function expectedPassage(text) {
  const m = text.match(/^## A running job\r?\n[\s\S]*?(?=^## |(?![\s\S]))/m);
  assert.ok(m, "ask/SKILL.md has a ## A running job section");
  return m[0].replace(/(\r?\n)(?:[ \t]*\r?\n)+$/, "$1");
}

test("AC-3302-1: the example names the task, answer, source and a repeatable command, with synthetic markers only", () => {
  for (const key of ["task", "answer", "source", "command", "decision"]) assert.ok(EXAMPLE[key], `example.json has ${key}`);
  assert.equal(EXAMPLE.source, `.agents/skills/${REL}`);
  assert.deepEqual(EXAMPLE.mirrors, TREES);
  assert.match(EXAMPLE.task, /already running/);
  assert.match(EXAMPLE.task, /starting another/);
  assert.match(EXAMPLE.kind, /never live evidence or a change to required reads/);
  const out = spawnSync(process.execPath, [SCRIPT, "--json"], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(`node ${SCRIPT.slice(REPO.length).replace(/^\//, "")} --json`, EXAMPLE.command);
  const r = JSON.parse(out.stdout);
  assert.deepEqual([r.task, r.answer, r.source, r.command], [EXAMPLE.task, EXAMPLE.answer, EXAMPLE.source, EXAMPLE.command]);
  assert.match(r.label, /Not live evidence/);
  const call = JSON.parse(syntheticRead(".claude/skills", 3, 4)).message.content[0];
  assert.deepEqual([call.type, call.name, call.input.offset, call.input.limit], ["tool_use", "Read", 3, 4]);
  assert.match(call.input.file_path, /^\/synthetic-project\/\.claude\/skills\/ask\/SKILL\.md$/);
});

test("AC-3302-1: the selected passage holds the running-job decision and leaves unrelated instructions out", () => {
  for (const tree of TREES) {
    const text = source(tree);
    const p = passage(text);
    assert.equal(p.text, expectedPassage(text), `${tree}: the passage is the whole running-job rule, by its heading`);
    assert.ok(p.text.startsWith(EXAMPLE.passage.start), `${tree}: starts at the heading anchor`);
    assert.ok(p.text.includes(EXAMPLE.decision), `${tree}: holds the decision`);
    for (const c of EXAMPLE.conditions) assert.ok(p.text.includes(c), `${tree}: keeps "${c}"`);
    for (const u of EXAMPLE.unrelated) {
      assert.ok(text.includes(u), `${tree}: "${u}" is still in the full reference (the control)`);
      assert.ok(!p.text.includes(u), `${tree}: the passage leaves out "${u}"`);
    }
    const lines = text.match(/[^\n]*\n|[^\n]+$/g);
    assert.equal(lines.slice(p.offset - 1, p.offset - 1 + p.limit).join(""), p.text);
  }
});

test("AC-3302-1: a pause of new starts keeps the run going; a direct stop ends it; a not-yet stop is not direct", () => {
  for (const tree of TREES) {
    const p = passage(source(tree)).text;
    const pause = bullet(p, "pause");
    const stop = bullet(p, "stop");
    assert.ok(pause && stop && pause !== stop, `${tree}: the pause and the direct stop are separate cases`);
    assert.ok(pause.includes(EXAMPLE.decision), `${tree}: the pause case keeps the running job`);
    assert.ok(!pause.includes(EXAMPLE.contrast.stop), `${tree}: the pause case never stops it`);
    assert.ok(stop.includes(EXAMPLE.contrast.ambiguous), `${tree}: the direct stop rules out a not-yet "stop"`);
    assert.ok(stop.includes("aimed at that run"), `${tree}: the direct stop names the run`);
  }
  assert.match(EXAMPLE.answer, /keeps going/);
  assert.match(EXAMPLE.answer, /stop it now, on any tier, with no question/);
  assert.match(EXAMPLE.answer, /not-yet sentence is not clear/);
});

test("AC-3302-1: replayed on both mirrors, the bounded Read resolves and costs fewer bytes than the whole file", () => {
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

test("AC-3302-1 control: an unbounded Read of the same file, priced the same way, costs the whole file", () => {
  for (const tree of TREES) {
    const dir = tmp("onrails-selection-pause-new-control-");
    put(dir, "logs/full.jsonl", `${syntheticRead(tree)}\n`);
    const call = JSON.parse(readFileSync(join(dir, "logs/full.jsonl"), "utf8")).message.content[0].input;
    assert.deepEqual(Object.keys(call), ["file_path"]);
    const t = readLines([join(dir, "logs")], join(REPO, tree)).totals;
    assert.deepEqual([t.reads, t.boundedReads, t.unresolved, t.unpriced, t.savedBytes], [1, 0, 0, 0, 0], tree);
    assert.equal(t.selectedBytes, bytes(source(tree)));
  }
});

test("AC-3302-1 catches: a cheaper read that stops early loses a required decision, and a missing anchor fails loudly", () => {
  const text = source(TREES[0]);
  const p = passage(text);
  const lines = text.match(/[^\n]*\n|[^\n]+$/g);
  const short = lines.slice(p.offset - 1, p.offset - 2 + p.limit).join("");
  assert.ok(EXAMPLE.conditions.some((c) => !short.includes(c)), "the last line carries a condition the shorter read misses");
  // Stopping after the pause case is cheaper but loses the direct stop and the not-yet exception.
  const pauseOnly = p.text.slice(0, p.text.indexOf("- **A clear stop"));
  assert.ok(pauseOnly.includes(EXAMPLE.decision) && !pauseOnly.includes(EXAMPLE.contrast.stop));
  assert.ok(!pauseOnly.includes(EXAMPLE.contrast.ambiguous));
  assert.throws(() => passage(text.replace(/^## A running job$/m, "## Something else")), /no "## A running job" heading/);
});
