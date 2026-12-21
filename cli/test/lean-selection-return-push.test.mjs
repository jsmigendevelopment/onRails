// #3302 slice 4: a returning coordinator who already loaded the coordinate entry must recover a handoff when only
// GitHub's API is unavailable: the remote accepts pushes, a builder's branch is on it, and no pull request can be opened.
// scripts/lean/examples/selection-return-push/ finds what can be recorded locally in coordinate/references/local-mode.md
// by stable anchors ("## Every case", and "## Push, no API" up to its other-host step), prices one synthetic bounded Read
// per passage with scripts/lean/read-lines.mjs (unchanged), and keeps one Read of the whole file as the control, on both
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
import { EXAMPLE, passage, passages, replay, syntheticRead } from "../../scripts/lean/examples/selection-return-push/replay.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/examples/selection-return-push/replay.mjs");
const REL = "coordinate/references/local-mode.md";
const TREES = [".agents/skills", ".claude/skills"];
const source = (tree) => readFileSync(join(REPO, tree, REL), "utf8");
const bytes = (s) => Buffer.byteLength(s, "utf8");
const trim = (s) => s.replace(/(\r?\n)(?:[ \t]*\r?\n)+$/, "$1");

/** The two passages found independently of replay.mjs, each with a regex over the whole file, trimmed. */
function expectedPassages(text) {
  const want = [
    /^## Every case\r?\n[\s\S]*?(?=^## No remote\r?$)/m,
    /^## Push, no API\r?\n[\s\S]*?(?=^8\. \*\*Another host:\*\*)/m,
  ];
  return want.map((re) => {
    const m = text.match(re);
    assert.ok(m, `local-mode.md has the passage ${re}`);
    assert.doesNotMatch(m[0].slice(1), /^## /m, "each end anchor is inside its start's section");
    return trim(m[0]);
  });
}

test("AC-3302-4: the example names the task, answer, source and a repeatable command, as a replay estimate", () => {
  for (const key of ["task", "answer", "source", "command", "decision"]) assert.ok(EXAMPLE[key], `example.json has ${key}`);
  assert.equal(EXAMPLE.source, `.agents/skills/${REL}`);
  assert.deepEqual(EXAMPLE.mirrors, TREES);
  assert.match(EXAMPLE.task, /accepts pushes/);
  assert.match(EXAMPLE.task, /No pull request can be opened/);
  assert.match(EXAMPLE.answer, /not No remote/);
  assert.match(EXAMPLE.answer, /A pushed branch is not an open pull request/);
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

test("AC-3302-4: the selected passages keep the common conditions and the local records, and leave the other cases out", () => {
  for (const tree of TREES) {
    const text = source(tree);
    const ps = passages(text);
    const [every, push] = ps.map((p) => p.text);
    const all = every + push;
    assert.deepEqual(ps.map((p) => p.text), expectedPassages(text), `${tree}: the passages are found by their anchors`);
    ps.forEach((p, i) => assert.ok(p.text.startsWith(EXAMPLE.passages[i].start), `${tree}: passage ${i + 1} starts at its anchor`));
    assert.ok(push.includes(EXAMPLE.decision), `${tree}: holds the no-local-merge decision`);
    for (const c of EXAMPLE.common) assert.ok(every.includes(c), `${tree}: keeps the common condition "${c}"`);
    for (const c of EXAMPLE.record) assert.ok(all.includes(c), `${tree}: keeps the local record "${c}"`);
    for (const u of EXAMPLE.unrelated) {
      assert.ok(text.includes(u), `${tree}: "${u}" is still in the full reference (the control)`);
      assert.ok(!all.includes(u), `${tree}: the passages leave out "${u}"`);
    }
    // The bounds are each passage's own lines in the current file, in order, with no overlap.
    const lines = text.match(/[^\n]*\n|[^\n]+$/g);
    for (const p of ps) assert.equal(lines.slice(p.offset - 1, p.offset - 1 + p.limit).join(""), p.text);
    assert.ok(ps[1].offset >= ps[0].offset + ps[0].limit, `${tree}: the passages don't overlap`);
  }
});

test("AC-3302-4: this case is told apart from No remote: the selection forbids the local merge the No remote case makes", () => {
  for (const tree of TREES) {
    const text = source(tree);
    const [, push] = passages(text).map((p) => p.text);
    const noRemote = text.match(/^## No remote\r?\n[\s\S]*?(?=^## )/m)[0];
    // No remote merges on main; Push, no API never does, because that merge could only reach the remote as a push to main.
    assert.match(noRemote, /git switch main && git merge --no-ff/, `${tree}: No remote merges locally`);
    assert.ok(push.includes(EXAMPLE.decision), `${tree}: Push, no API forbids it`);
    assert.match(push, /could only reach the remote as a push to main/, `${tree}: and says why`);
    assert.ok(push.includes(EXAMPLE.pushedBranch.pushes), `${tree}: pushes still work`);
  }
});

test("AC-3302-4: a pushed branch alone is not evidence of an open pull request", () => {
  for (const tree of TREES) {
    const [every, push] = passages(source(tree)).map((p) => p.text);
    const { noPullRequest, queued, claim, verify } = EXAMPLE.pushedBranch;
    // In local mode the builder pushes with no pull request: a branch on the remote is the expected state without one.
    assert.ok(every.includes(noPullRequest), `${tree}: the builder pushes with no pull request`);
    // Opening one is an API-only action that waits in the queue, so the branch and the pull request come apart.
    assert.ok(push.includes(queued), `${tree}: opening the pull request is a queued pr-open line`);
    assert.match(push, /\*\*Queue every API-only action\*\* \(open a pull request/, `${tree}: opening it needs the API`);
    // The branch counts as a claim, and each queued line is checked against GitHub before it is replayed.
    assert.ok(push.includes(claim), `${tree}: a remote branch marks a claim when picking`);
    assert.ok(push.includes(verify), `${tree}: the replay checks the pull request exists first`);
    assert.match(EXAMPLE.answer, /only a queued pr-open line/);
  }
});

test("AC-3302-4: replayed on both mirrors, every bounded Read resolves and together they cost fewer bytes than one Read of the whole file", () => {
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

test("AC-3302-4 control: an unbounded Read of the same file, priced the same way, costs the whole file", () => {
  for (const tree of TREES) {
    const dir = tmp("onrails-selection-return-push-control-");
    put(dir, "logs/full.jsonl", `${syntheticRead(tree)}\n`); // no offset, no limit: a full read
    const call = JSON.parse(readFileSync(join(dir, "logs/full.jsonl"), "utf8")).message.content[0].input;
    assert.deepEqual(Object.keys(call), ["file_path"]);
    const t = readLines([join(dir, "logs")], join(REPO, tree)).totals;
    assert.deepEqual([t.reads, t.boundedReads, t.unresolved, t.unpriced, t.savedBytes], [1, 0, 0, 0, 0], tree);
    assert.equal(t.selectedBytes, bytes(source(tree)));
  }
});

test("AC-3302-4 catches: the Push, no API section alone loses the common conditions, and missing anchors fail loudly", () => {
  const text = source(TREES[0]);
  const push = passage(text, EXAMPLE.passages[1]).text;
  assert.ok(EXAMPLE.common.some((c) => !push.includes(c)), "the push section alone misses a common condition");
  assert.ok(!push.includes(EXAMPLE.pushedBranch.noPullRequest), "the push section alone misses the no-pull-request brief");
  const every = passage(text, EXAMPLE.passages[0]).text;
  assert.ok(!every.includes(EXAMPLE.decision), "the common steps alone miss the no-local-merge decision");
  assert.throws(() => passages(text.replace(/^## Every case$/m, "## All cases")), /no "## Every case" line/);
  assert.throws(() => passages(text.replace(/^## No remote$/m, "## Without a remote")), /no "## No remote" line/);
  assert.throws(() => passages(text.replace(/^8\. \*\*Another host:\*\*/m, "8. **Other hosts:**")), /no "8\. \*\*Another host:\*\*" line/);
});
