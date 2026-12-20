// #3301 slice 2: a returning coordinator who already loaded the coordinate entry must finish the record of a completed
// job that has usage but no price. scripts/lean/examples/selection-job-cost/ finds the cost fields and the handling of
// absent cost evidence in coordinate/references/insights.md by stable anchors (the envelope with its unknown-value
// rules, "## What a run cost (#380)", and the usage object's null rule), prices one synthetic bounded Read per passage
// with scripts/lean/read-lines.mjs (unchanged), and keeps one Read of the whole file as the control, on both skill
// mirrors. Synthetic markers only: no session log, no model call. No line number or byte total is hard-coded here:
// each is measured from the current files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { readLines } from "../../scripts/lean/read-lines.mjs";
import { EXAMPLE, passage, passages, replay, syntheticRead } from "../../scripts/lean/examples/selection-job-cost/replay.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/examples/selection-job-cost/replay.mjs");
const REL = "coordinate/references/insights.md";
const TREES = [".agents/skills", ".claude/skills"];
const source = (tree) => readFileSync(join(REPO, tree, REL), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
const trim = (s) => s.replace(/(\r?\n)(?:[ \t]*\r?\n)+$/, "$1");

/** The three passages found independently of replay.mjs, each with a regex over the whole file, trimmed. */
function expectedPassages(text) {
  const want = [
    /^## The envelope \(every kind\)\r?\n[\s\S]*?(?=^Optional `source=board`)/m,
    /^## What a run cost \(#380\)\r?\n[\s\S]*?(?=^## What a run used \(#2079\))/m,
    /^- \*\*Unknown values are `null`,\*\*[\s\S]*?(?=^## A pull request's size \(#427\))/m,
  ];
  return want.map((re) => {
    const m = text.match(re);
    assert.ok(m, `insights.md has the passage ${re}`);
    assert.doesNotMatch(m[0].slice(1), /^## /m, "each end anchor is inside its start's section");
    return trim(m[0]);
  });
}

test("AC-3301-2-1: the example names the task, answer, source and a repeatable command, as a replay estimate", () => {
  for (const key of ["task", "answer", "source", "command", "decision"]) assert.ok(EXAMPLE[key], `example.json has ${key}`);
  assert.equal(EXAMPLE.source, `.agents/skills/${REL}`);
  assert.deepEqual(EXAMPLE.mirrors, TREES);
  assert.match(EXAMPLE.task, /has usage but no price/);
  assert.match(EXAMPLE.answer, /no price field/);
  assert.match(EXAMPLE.answer, /never a zero/);
  assert.match(EXAMPLE.kind, /replay estimate/);
  assert.match(EXAMPLE.kind, /never live evidence or a change to required reads/);
  // The example itself names no model: it is about the rule, not a record.
  assert.doesNotMatch(JSON.stringify(EXAMPLE), /claude-[a-z]+-\d|\b(?:opus|sonnet|haiku|fable|gpt)[- ]?\d/i);
  const out = spawnSync(process.execPath, [SCRIPT, "--json"], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(`node ${SCRIPT.slice(REPO.length).replace(/^\//, "")} --json`, EXAMPLE.command);
  const r = JSON.parse(out.stdout);
  assert.deepEqual([r.task, r.answer, r.source, r.command], [EXAMPLE.task, EXAMPLE.answer, EXAMPLE.source, EXAMPLE.command]);
  assert.match(r.label, /Not live evidence/);
  // Each synthetic Read is a structured tool_use under a synthetic project path.
  const call = JSON.parse(syntheticRead(".claude/skills", 3, 4, 2)).message.content[0];
  assert.deepEqual([call.type, call.name, call.id, call.input.offset, call.input.limit], ["tool_use", "Read", "synthetic-read-2", 3, 4]);
  assert.match(call.input.file_path, /^\/synthetic-project\/\.claude\/skills\/coordinate\/references\/insights\.md$/);
});

test("AC-3301-2-1: the selected passages hold the cost fields, the envelope and every absent-evidence rule, and leave unrelated instructions out", () => {
  for (const tree of TREES) {
    const text = source(tree);
    const ps = passages(text);
    const all = ps.map((p) => p.text).join("");
    assert.deepEqual(ps.map((p) => p.text), expectedPassages(text), `${tree}: the passages are found by their anchors`);
    ps.forEach((p, i) => assert.ok(p.text.startsWith(EXAMPLE.passages[i].start), `${tree}: passage ${i + 1} starts at its anchor`));
    assert.ok(all.includes(EXAMPLE.decision), `${tree}: holds the cost fields`);
    for (const f of EXAMPLE.envelope) assert.ok(ps[0].text.includes(f), `${tree}: keeps envelope field ${f}`);
    for (const a of EXAMPLE.absent) assert.ok(all.includes(a), `${tree}: keeps "${a}"`);
    // The record has no price field to fill: nothing selected names one, so no reader takes a zero for a price.
    assert.doesNotMatch(all, /\bprice\b|\bcurrency\b|\bdollars?\b/i, `${tree}: no price field in the cost rules`);
    for (const u of EXAMPLE.unrelated) {
      assert.ok(text.includes(u), `${tree}: "${u}" is still in the full reference (the control)`);
      assert.ok(!all.includes(u), `${tree}: the passages leave out "${u}"`);
    }
    // The bounds are each passage's own lines in the current file, in order, with no overlap.
    const lines = text.match(/[^\n]*\n|[^\n]+$/g);
    for (const p of ps) assert.equal(lines.slice(p.offset - 1, p.offset - 1 + p.limit).join(""), p.text);
    for (let i = 1; i < ps.length; i += 1) assert.ok(ps[i].offset >= ps[i - 1].offset + ps[i - 1].limit, `${tree}: passages ${i} and ${i + 1} don't overlap`);
  }
});

test("AC-3301-2-2: replayed on both mirrors, every bounded Read resolves and together they cost fewer bytes than one Read of the whole file", () => {
  const r = replay(TREES.map((t) => join(REPO, t)));
  assert.deepEqual(Object.keys(r.mirrors), TREES);
  for (const tree of TREES) {
    const text = source(tree);
    const want = expectedPassages(text);
    const m = r.mirrors[tree];
    const t = m.report.totals;
    const c = m.control.totals;
    const n = EXAMPLE.passages.length;
    assert.equal(m.report.status, "measured", tree);
    assert.deepEqual(Object.keys(m.report.skills), ["coordinate"], tree);
    assert.deepEqual([t.reads, t.boundedReads, t.unresolved, t.unpriced], [n, n, 0, 0], `${tree}: every read resolved and priced`);
    assert.equal(t.selectedBytes, want.reduce((s, p) => s + bytes(p), 0), `${tree}: selected bytes are the passages' own bytes`);
    assert.equal(m.control.status, "measured", tree);
    assert.deepEqual([c.reads, c.boundedReads, c.unresolved, c.unpriced, c.savedBytes], [1, 0, 0, 0, 0], `${tree}: the control is one whole read`);
    assert.equal(c.selectedBytes, bytes(text), `${tree}: the control is the whole current file`);
    assert.ok(t.selectedBytes < c.selectedBytes, `${tree}: ${t.selectedBytes} B < ${c.selectedBytes} B`);
    assert.deepEqual([m.passageBytes, m.fileBytes], [t.selectedBytes, c.selectedBytes]);
    assert.deepEqual(m.reads.map((x) => x.offset), passages(text).map((p) => p.offset));
  }
});

test("AC-3301-2-2 control: an unbounded Read of the same file, priced the same way, costs the whole file", () => {
  for (const tree of TREES) {
    const dir = tmp("onrails-selection-job-cost-control-");
    put(dir, "logs/full.jsonl", `${syntheticRead(tree)}\n`); // no offset, no limit: a full read
    const call = JSON.parse(readFileSync(join(dir, "logs/full.jsonl"), "utf8")).message.content[0].input;
    assert.deepEqual(Object.keys(call), ["file_path"]);
    const t = readLines([join(dir, "logs")], join(REPO, tree)).totals;
    assert.deepEqual([t.reads, t.boundedReads, t.unresolved, t.unpriced, t.savedBytes], [1, 0, 0, 0, 0], tree);
    assert.equal(t.selectedBytes, bytes(source(tree)));
  }
});

test("AC-3301-2-1 catches: the cost section alone loses the null rule and the envelope, and missing anchors fail loudly", () => {
  const text = source(TREES[0]);
  const cost = passage(text, EXAMPLE.passages[1]).text;
  assert.ok(EXAMPLE.absent.some((a) => !cost.includes(a)), "the cost section alone misses an absent-evidence rule");
  assert.ok(!cost.includes("optional `model_from`"), "the cost section alone misses the envelope");
  assert.throws(() => passages(text.replace(/^## What a run cost \(#380\)$/m, "## Something else")), /no "## What a run cost \(#380\)" line/);
  assert.throws(() => passages(text.replace(/^## A pull request's size \(#427\)$/m, "## Sizes")), /no "## A pull request's size \(#427\)" line/);
  assert.throws(() => passages(text.replace(/^Optional `source=board`/m, "Optional `src=board`")), /no "Optional `source=board`" line/);
});
