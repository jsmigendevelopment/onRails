// #3300 slice 2: a returning builder who already loaded the build entry checks the contract of a documented public
// endpoint that gains a response field. scripts/lean/examples/selection-module-api/ finds the versioning rule
// ("## 8. A versioned API from day one") and the public description rule ("## 15. OpenAPI for every public route") in
// build/references/app-conventions.md by their headings, prices one synthetic bounded Read per passage with
// scripts/lean/read-lines.mjs (unchanged), and keeps one Read of the whole file as the control, on both skill mirrors.
// Synthetic markers only: no session log, no model call. No line number or byte total is hard-coded here: each is
// measured from the current files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { readLines } from "../../scripts/lean/read-lines.mjs";
import { EXAMPLE, passage, passages, replay, syntheticRead } from "../../scripts/lean/examples/selection-module-api/replay.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/examples/selection-module-api/replay.mjs");
const REL = "build/references/app-conventions.md";
const TREES = [".agents/skills", ".claude/skills"];
const source = (tree) => readFileSync(join(REPO, tree, REL), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");

/** The two sections found independently of replay.mjs: heading to the next "## " heading, trailing blank lines trimmed. */
function expectedPassages(text) {
  return [/^## 8\. A versioned API from day one\r?\n[\s\S]*?(?=^## |(?![\s\S]))/m, /^## 15\. OpenAPI for every public route\r?\n[\s\S]*?(?=^## |(?![\s\S]))/m].map((re) => {
    const m = text.match(re);
    assert.ok(m, `app-conventions.md matches ${re}`);
    return m[0].replace(/(\r?\n)(?:[ \t]*\r?\n)+$/, "$1");
  });
}

test("AC-3300-2: the example names the task, answer, source and a repeatable command, as a replay estimate", () => {
  for (const key of ["task", "answer", "source", "command", "decision"]) assert.ok(EXAMPLE[key], `example.json has ${key}`);
  assert.equal(EXAMPLE.source, `.agents/skills/${REL}`);
  assert.deepEqual(EXAMPLE.mirrors, TREES);
  assert.match(EXAMPLE.task, /public handler/);
  assert.match(EXAMPLE.task, /response field/);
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

test("AC-3300-2: the passages keep the versioning and OpenAPI rules, though separate, and leave unrelated instructions out", () => {
  for (const tree of TREES) {
    const text = source(tree);
    const ps = passages(text);
    assert.deepEqual(ps.map((p) => p.text), expectedPassages(text), `${tree}: each passage is its whole section, by heading`);
    const lines = text.match(/[^\n]*\n|[^\n]+$/g);
    for (const p of ps) assert.equal(lines.slice(p.offset - 1, p.offset - 1 + p.limit).join(""), p.text, `${tree}: bounds match`);
    const [v, o] = ps.map((p) => p.text);
    assert.ok(v.includes(EXAMPLE.decision), `${tree}: holds the decision`);
    for (const c of EXAMPLE.versioning) assert.ok(v.includes(c), `${tree}: versioning keeps "${c}"`);
    for (const c of EXAMPLE.openapi) assert.ok(o.includes(c), `${tree}: OpenAPI keeps "${c}"`);
    const all = v + o;
    for (const u of EXAMPLE.unrelated) {
      assert.ok(text.includes(u), `${tree}: "${u}" is still in the full reference (the control)`);
      assert.ok(!all.includes(u), `${tree}: the passages leave out "${u}"`);
    }
    for (const w of [/optional field is not breaking/, /\/api\/v2/, /Deprecation and Sunset/, /Zod schema/, /OpenAPI document/, /never a hand-written copy/]) {
      assert.match(EXAMPLE.answer, w, "the answer carries both rules");
    }
  }
});

test("AC-3300-2: replayed on both mirrors, every bounded Read resolves and together they cost fewer bytes than the whole file", () => {
  const r = replay(TREES.map((t) => join(REPO, t)));
  assert.deepEqual(Object.keys(r.mirrors), TREES);
  for (const tree of TREES) {
    const text = source(tree);
    const want = expectedPassages(text).reduce((s, p) => s + bytes(p), 0);
    const m = r.mirrors[tree];
    const t = m.report.totals;
    const c = m.control.totals;
    assert.equal(m.report.status, "measured", tree);
    assert.deepEqual(Object.keys(m.report.skills), ["build"], tree);
    assert.deepEqual([t.reads, t.boundedReads, t.unresolved, t.unpriced], [2, 2, 0, 0], `${tree}: two reads, resolved and priced`);
    assert.equal(t.selectedBytes, want, `${tree}: selected bytes are the passages' own bytes`);
    assert.deepEqual([c.reads, c.boundedReads, c.unresolved, c.unpriced, c.selectedBytes], [1, 0, 0, 0, bytes(text)], `${tree}: control is the whole file`);
    assert.ok(t.selectedBytes < c.selectedBytes, `${tree}: ${t.selectedBytes} B < ${c.selectedBytes} B`);
    assert.deepEqual([m.passageBytes, m.fileBytes], [t.selectedBytes, c.selectedBytes]);
  }
});

test("AC-3300-2 control: an unbounded Read of the same file, priced by read-lines.mjs, costs the whole file", () => {
  for (const tree of TREES) {
    const dir = tmp("onrails-selection-module-api-control-");
    put(dir, "logs/full.jsonl", `${syntheticRead(tree)}\n`);
    const t = readLines([join(dir, "logs")], join(REPO, tree)).totals;
    assert.deepEqual([t.reads, t.boundedReads, t.unresolved, t.savedBytes], [1, 0, 0, 0], tree);
    assert.equal(t.selectedBytes, bytes(source(tree)));
  }
});

test("AC-3300-2 catches: a cheaper selection that drops either section loses a required decision, and a missing anchor fails loudly", () => {
  const text = source(TREES[0]);
  const [v, o] = passages(text).map((p) => p.text);
  assert.ok(EXAMPLE.openapi.some((c) => !v.includes(c)), "the versioning section alone loses the OpenAPI rule");
  assert.ok(EXAMPLE.versioning.some((c) => !o.includes(c)), "the OpenAPI section alone loses the versioning rule");
  // Stopping section 8 after its bullet list is cheaper but drops which changes are breaking.
  const bullets = passage(text, EXAMPLE.passages[0].start).text.split(/\r?\n\r?\n/).slice(0, 2).join("\n\n");
  assert.ok(bullets.length < v.length && !bullets.includes(EXAMPLE.decision), "the bullet list alone loses the breaking-change decision");
  assert.throws(() => passages(text.replace(/^## 15\. OpenAPI for every public route$/m, "## Something else")), /no "## 15\. OpenAPI for every public route" heading/);
});
