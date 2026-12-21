// #3302 slice 3: a returning coordinator who already loaded the coordinate entry works in a repository with no remote
// and must find which local work can continue and what stays pending. scripts/lean/examples/selection-return-remote/
// finds the answer in coordinate/references/local-mode.md from its "## Every case" heading through the "## No remote"
// section, prices one synthetic bounded Read of it with scripts/lean/read-lines.mjs (unchanged), and keeps the whole
// file as the control, on both skill mirrors. Synthetic markers only: no session log, no model call.
// No line number or byte total is hard-coded here: each is measured from the current files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { readLines } from "../../scripts/lean/read-lines.mjs";
import { EXAMPLE, passage, replay, syntheticRead } from "../../scripts/lean/examples/selection-return-remote/replay.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/examples/selection-return-remote/replay.mjs");
const REL = "coordinate/references/local-mode.md";
const TREES = [".agents/skills", ".claude/skills"];
const source = (tree) => readFileSync(join(REPO, tree, REL), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
const splitAll = (text) => text.match(/[^\n]*\n|[^\n]+$/g);
const trimTail = (s) => s.replace(/(\r?\n)(?:[ \t]*\r?\n)+$/, "$1");

/** One "## " section found independently of replay.mjs: its heading up to the next "## " heading, trimmed. */
function section(text, heading) {
  const esc = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = text.match(new RegExp(`^${esc}\\r?\\n[\\s\\S]*?(?=^## |(?![\\s\\S]))`, "m"));
  assert.ok(m, `local-mode.md has a ${heading} section`);
  return m[0];
}

/** Every case and No remote, found independently: the first section through the second, which follows it directly. */
function expectedPassage(text) {
  const every = section(text, "## Every case");
  const none = section(text, "## No remote");
  assert.ok(text.includes(every + none), "No remote follows Every case directly");
  return trimTail(every + none);
}

test("AC-3302-3: the example names the task, answer, source and a repeatable command, with synthetic markers only", () => {
  for (const key of ["task", "answer", "source", "command", "decision"]) assert.ok(EXAMPLE[key], `example.json has ${key}`);
  assert.equal(EXAMPLE.source, `.agents/skills/${REL}`);
  assert.deepEqual(EXAMPLE.mirrors, TREES);
  assert.match(EXAMPLE.task, /`git remote` prints nothing/);
  assert.match(EXAMPLE.task, /pending/);
  assert.match(EXAMPLE.kind, /replay estimate/);
  assert.match(EXAMPLE.kind, /never live evidence or a change to required reads/);
  const out = spawnSync(process.execPath, [SCRIPT, "--json"], { cwd: REPO, encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(`node ${SCRIPT.slice(REPO.length).replace(/^\//, "")} --json`, EXAMPLE.command);
  const r = JSON.parse(out.stdout);
  assert.deepEqual([r.task, r.answer, r.source, r.command], [EXAMPLE.task, EXAMPLE.answer, EXAMPLE.source, EXAMPLE.command]);
  assert.match(r.label, /Not live evidence/);
  // The synthetic Read is a structured tool_use under a synthetic project path.
  const call = JSON.parse(syntheticRead(".claude/skills", 3, 4)).message.content[0];
  assert.deepEqual([call.type, call.name, call.input.offset, call.input.limit], ["tool_use", "Read", 3, 4]);
  assert.match(call.input.file_path, /^\/synthetic-project\/\.claude\/skills\/coordinate\/references\/local-mode\.md$/);
});

test("AC-3302-3: the passage holds Every case and No remote, the merge decision and pending work, and leaves the push-only case out", () => {
  for (const tree of TREES) {
    const text = source(tree);
    const p = passage(text);
    assert.equal(p.text, expectedPassage(text), `${tree}: the passage is Every case plus No remote, by their headings`);
    assert.ok(p.text.startsWith(EXAMPLE.passage.start), `${tree}: starts at the heading anchor`);
    assert.ok(p.text.includes(`\n${EXAMPLE.passage.through}\n`), `${tree}: runs through the No remote section`);
    assert.ok(p.text.includes(EXAMPLE.decision), `${tree}: holds the decision`);
    for (const c of EXAMPLE.conditions) assert.ok(p.text.includes(c), `${tree}: keeps "${c}"`);
    for (const u of EXAMPLE.unrelated) {
      assert.ok(text.includes(u), `${tree}: "${u}" is still in the full reference (the control)`);
      assert.ok(!p.text.includes(u), `${tree}: the passage leaves out "${u}"`);
    }
    // The bounds are the passage's own lines in the current file.
    assert.equal(splitAll(text).slice(p.offset - 1, p.offset - 1 + p.limit).join(""), p.text);
  }
});

test("AC-3302-3: the answer says what continues locally and what stays pending until a remote exists", () => {
  for (const want of [/docs\/issues\//, /no pull request/, /fresh review/, /clean worktree of the reviewed sha/, /has-records exits 0/, /git merge --no-ff/]) {
    assert.match(EXAMPLE.answer, want, `continues: ${want}`);
  }
  for (const want of [/always-stop/, /needs-human/, /Waiting on you/, /waiting for review/, /until a remote appears/]) {
    assert.match(EXAMPLE.answer, want, `pending: ${want}`);
  }
});

test("AC-3302-3: replayed on both mirrors, the bounded Read resolves and costs fewer bytes than the whole file", () => {
  const r = replay(TREES.map((t) => join(REPO, t)));
  assert.deepEqual(Object.keys(r.mirrors), TREES);
  for (const tree of TREES) {
    const text = source(tree);
    const want = expectedPassage(text);
    const m = r.mirrors[tree];
    const t = m.report.totals;
    assert.equal(m.report.status, "measured", tree);
    assert.deepEqual(Object.keys(m.report.skills), ["coordinate"], tree);
    assert.deepEqual([t.reads, t.boundedReads, t.unresolved, t.unpriced], [1, 1, 0, 0], `${tree}: one read, resolved and priced`);
    assert.equal(t.selectedBytes, bytes(want), `${tree}: selected bytes are the passage's own bytes`);
    assert.equal(t.fullBytes, bytes(text), `${tree}: the control is the whole current file`);
    assert.equal(t.savedBytes, bytes(text) - bytes(want));
    assert.ok(t.selectedBytes < t.fullBytes, `${tree}: ${t.selectedBytes} B < ${t.fullBytes} B`);
    assert.deepEqual([m.passageBytes, m.fileBytes], [t.selectedBytes, t.fullBytes]);
  }
});

test("AC-3302-3 control: an unbounded Read of the same file, priced the same way, costs the whole file", () => {
  for (const tree of TREES) {
    const dir = tmp("onrails-selection-return-remote-control-");
    put(dir, "logs/full.jsonl", `${syntheticRead(tree)}\n`); // no offset, no limit: a full read
    const call = JSON.parse(readFileSync(join(dir, "logs/full.jsonl"), "utf8")).message.content[0].input;
    assert.deepEqual(Object.keys(call), ["file_path"]);
    const t = readLines([join(dir, "logs")], join(REPO, tree)).totals;
    assert.deepEqual([t.reads, t.boundedReads, t.unresolved, t.unpriced, t.savedBytes], [1, 0, 0, 0, 0], tree);
    assert.equal(t.selectedBytes, bytes(source(tree)));
  }
});

test("AC-3302-3 catches: a cheaper selection loses a required decision, and a missing anchor fails loudly", () => {
  const text = source(TREES[0]);
  const p = passage(text);
  const missing = (s) => [EXAMPLE.decision, ...EXAMPLE.conditions].filter((c) => !s.includes(c));
  // No remote alone is cheaper but loses the common instructions (fresh reviewer, always-stop list, person gates).
  const noRemoteOnly = trimTail(section(text, "## No remote"));
  assert.ok(bytes(noRemoteOnly) < bytes(p.text));
  assert.ok(missing(noRemoteOnly).includes("The always-stop list applies in every case."), "No remote alone drops the always-stop list");
  assert.ok(missing(noRemoteOnly).includes("Each still goes to a fresh reviewer before it merges."), "No remote alone drops the review step");
  // Every case alone is cheaper but loses the merge decision and what waits for a remote.
  const everyOnly = trimTail(section(text, "## Every case"));
  assert.ok(bytes(everyOnly) < bytes(p.text));
  assert.ok(missing(everyOnly).includes(EXAMPLE.decision), "Every case alone drops the merge decision");
  assert.ok(missing(everyOnly).includes("**A remote appears?** Leave this case."), "Every case alone drops what waits for a remote");
  // A read that stops one line early loses the last pending step.
  const short = splitAll(text).slice(p.offset - 1, p.offset - 2 + p.limit).join("");
  assert.ok(missing(short).length > 0, "the last line carries a condition the shorter read misses");
  assert.throws(() => passage(text.replace(/^## Every case$/m, "## Something else")), /no "## Every case" heading/);
  assert.throws(() => passage(text.replace(/^## No remote$/m, "## Something else")), /no "## No remote" heading after "## Every case"/);
});
