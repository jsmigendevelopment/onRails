// #3302 slice 2: a returning coordinator who already loaded the coordinate entry has a cached board from its last sweep
// and no GitHub API quota left. scripts/lean/examples/selection-return-budget/ finds what continues locally, when the
// next API read is safe and what to do before resuming in coordinate/references/local-mode.md by stable anchors (the
// "## Low or exhausted API" section, and "Push, no API" step 7, "Rate-limited"), prices one synthetic bounded Read per
// passage with scripts/lean/read-lines.mjs (unchanged), and keeps one Read of the whole file as the control, on both
// skill mirrors. Synthetic markers only: no session log, no model call. No line number or byte total is hard-coded
// here: each is measured from the current files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { readLines } from "../../scripts/lean/read-lines.mjs";
import { EXAMPLE, passage, passages, replay, syntheticRead } from "../../scripts/lean/examples/selection-return-budget/replay.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/examples/selection-return-budget/replay.mjs");
const REL = "coordinate/references/local-mode.md";
const TREES = [".agents/skills", ".claude/skills"];
const source = (tree) => readFileSync(join(REPO, tree, REL), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
const trim = (s) => s.replace(/(\r?\n)(?:[ \t]*\r?\n)+$/, "$1");
const REQUIRED = () => [EXAMPLE.decision, ...EXAMPLE.reset, ...EXAMPLE.local, ...EXAMPLE.resume, ...EXAMPLE.stop];

/** The two passages found independently of replay.mjs, each with a regex over the whole file, trimmed. */
function expectedPassages(text) {
  const want = [
    /^## Low or exhausted API\r?\n[\s\S]*?(?=^## Pick the case)/m,
    /^7\. \*\*Rate-limited:\*\*[\s\S]*?(?=^8\. \*\*Another host:\*\*)/m,
  ];
  return want.map((re) => {
    const m = text.match(re);
    assert.ok(m, `local-mode.md has the passage ${re}`);
    assert.doesNotMatch(m[0].slice(1), /^## /m, "each end anchor is inside its start's section");
    return trim(m[0]);
  });
}

test("AC-3302-2: the example names the task with its reset time, the answer, source and a repeatable command, as a replay estimate", () => {
  for (const key of ["task", "answer", "source", "command", "decision"]) assert.ok(EXAMPLE[key], `example.json has ${key}`);
  assert.equal(EXAMPLE.source, `.agents/skills/${REL}`);
  assert.deepEqual(EXAMPLE.mirrors, TREES);
  assert.equal(EXAMPLE.passages[0].start, "## Low or exhausted API", "the starting anchor is the Low or exhausted API section");
  // The cached board and the spent quota are in the task, and the reset time stays visible in task and answer.
  assert.match(EXAMPLE.task, /<project>-issues\.json and <project>-prs\.json/);
  assert.match(EXAMPLE.task, /remaining 0/);
  const times = EXAMPLE.task.match(/\b\d{2}:\d{2} UTC\b/g);
  assert.equal(times?.length, 2, "the task gives both reset times");
  const later = [...times].sort().at(-1);
  assert.ok(EXAMPLE.answer.includes(`until ${later}, the later of the two reset times`), "the answer waits for the later reset");
  assert.match(EXAMPLE.answer, /retry-after/);
  assert.match(EXAMPLE.answer, /no API read/);
  assert.match(EXAMPLE.answer, /isn't done already/);
  assert.match(EXAMPLE.kind, /replay estimate/);
  assert.match(EXAMPLE.kind, /never live evidence or a change to required reads/);
  const out = spawnSync(process.execPath, [SCRIPT, "--json"], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(`node ${SCRIPT.slice(REPO.length).replace(/^\//, "")} --json`, EXAMPLE.command);
  const r = JSON.parse(out.stdout);
  assert.deepEqual([r.task, r.answer, r.source, r.command], [EXAMPLE.task, EXAMPLE.answer, EXAMPLE.source, EXAMPLE.command]);
  assert.match(r.label, /Not live evidence/);
  // Each synthetic Read is a structured tool_use under a synthetic project path.
  const call = JSON.parse(syntheticRead(".claude/skills", 3, 4, 2)).message.content[0];
  assert.deepEqual([call.type, call.name, call.id, call.input.offset, call.input.limit], ["tool_use", "Read", "synthetic-read-2", 3, 4]);
  assert.match(call.input.file_path, /^\/synthetic-project\/\.claude\/skills\/coordinate\/references\/local-mode\.md$/);
});

test("AC-3302-2: the selected passages keep the reset timing, the local work, the resume conditions and the stop rule, and leave unrelated instructions out", () => {
  for (const tree of TREES) {
    const text = source(tree);
    const ps = passages(text);
    const all = ps.map((p) => p.text).join("");
    assert.deepEqual(ps.map((p) => p.text), expectedPassages(text), `${tree}: the passages are found by their anchors`);
    ps.forEach((p, i) => assert.ok(p.text.startsWith(EXAMPLE.passages[i].start), `${tree}: passage ${i + 1} starts at its anchor`));
    for (const s of REQUIRED()) assert.ok(all.includes(s), `${tree}: keeps "${s}"`);
    // The reset timing and the hand-off to step 7 are in the first passage; picking, claiming and resuming in the second.
    for (const s of EXAMPLE.reset) assert.ok(ps[0].text.includes(s), `${tree}: the reset timing "${s}" is in the starting section`);
    for (const s of EXAMPLE.resume) assert.ok(ps[1].text.includes(s), `${tree}: the resume condition "${s}" is in step 7`);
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

test("AC-3302-2: replayed on both mirrors, every bounded Read resolves and together they cost fewer bytes than one Read of the whole file", () => {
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

test("AC-3302-2 control: an unbounded Read of the same file, priced the same way, costs the whole file", () => {
  for (const tree of TREES) {
    const dir = tmp("onrails-selection-return-budget-control-");
    put(dir, "logs/full.jsonl", `${syntheticRead(tree)}\n`); // no offset, no limit: a full read
    const call = JSON.parse(readFileSync(join(dir, "logs/full.jsonl"), "utf8")).message.content[0].input;
    assert.deepEqual(Object.keys(call), ["file_path"]);
    const t = readLines([join(dir, "logs")], join(REPO, tree)).totals;
    assert.deepEqual([t.reads, t.boundedReads, t.unresolved, t.unpriced, t.savedBytes], [1, 0, 0, 0, 0], tree);
    assert.equal(t.selectedBytes, bytes(source(tree)));
  }
});

test("AC-3302-2 catches: a cheaper selection loses a required decision, and missing anchors fail loudly", () => {
  const text = source(TREES[0]);
  const [first, second] = EXAMPLE.passages.map((a) => passage(text, a).text);
  // The starting section alone has the reset time but not the conditions for resuming reads.
  assert.ok(EXAMPLE.resume.some((s) => !first.includes(s)), "the Low or exhausted API section alone misses a resume condition");
  // Step 7 alone has the resume conditions but loses the reset timing and the under-20% stop rule.
  assert.ok(EXAMPLE.reset.some((s) => !second.includes(s)), "step 7 alone misses the reset timing");
  assert.ok(EXAMPLE.stop.some((s) => !second.includes(s)), "step 7 alone misses the under-20% stop rule");
  // A first read that stops one line early drops the under-20% stop rule at the section's end.
  const p = passage(text, EXAMPLE.passages[0]);
  const lines = text.match(/[^\n]*\n|[^\n]+$/g);
  const short = lines.slice(p.offset - 1, p.offset - 2 + p.limit).join("");
  assert.ok(REQUIRED().some((s) => !short.includes(s) && !second.includes(s)), "the section's last line carries a required rule");
  assert.throws(() => passages(text.replace(/^## Low or exhausted API$/m, "## Something else")), /no "## Low or exhausted API" line/);
  assert.throws(() => passages(text.replace(/^## Pick the case$/m, "## Cases")), /no "## Pick the case" line/);
  assert.throws(() => passages(text.replace(/^7\. \*\*Rate-limited:\*\*/m, "7. **Limited:**")), /no "7\. \*\*Rate-limited:\*\*" line/);
});
