// #3277 slice 4 (M1): two saved routes through `ask` for "an ordinary decision ask, unanswered versus answered",
// replayed with the existing reader scripts/lean/reference-cost.mjs against both skill trees. Synthetic loop logs, not
// measured sessions; no model call, no ask is sent and no reply is processed.
//
// Route explanation (the step that selects each file, current instructions on aimain). Both routes send one ordinary
// ⏳ decision ask to the person, whose recorded input is typing, so voice.md is skipped. notify.mjs prints `sent`, so
// the entry's "Held or missing pings" does not load notifications.md. Step 0 only cites agent-rules.md for rule 16 and
// gives the search itself, so it is not a required read.
// - first.txt, the question stays unanswered.
//   1. ask/SKILL.md: the entry. AGENTS.md sends every agent to its "Who you're working with" section first.
//   2. ask/references/exceptions.md: the entry's step 1, "**Before an owner request**, follow
//      `references/exceptions.md`", whose `request` steps 2 and 3 then use unchanged.
//   No reply arrives. Step 6 says "**Keep going** on other safe work. Never wait.", and the message's "If you don't
//   answer:" line already says what happens meanwhile. The entry's "Replies" section loads replies.md only when "A
//   reply to an ask came in", and replies.md itself says it is "Not for sending an ask", so nothing further is opened.
// - second.txt, a reply to the ask comes in on the issue.
//   1. ask/SKILL.md and 2. ask/references/exceptions.md: the same two reads (the cost both routes share).
//   3. ask/references/replies.md: selected by the entry's "Replies" ("Load `references/replies.md` now") and its
//      References row ("A reply to an ask comes in"). Its steps check who counts as the person and the ask's current
//      revision, record the decision and pick the work back up. Its pointers are commands (trust.mjs, board.mjs,
//      insights.mjs) or project files (AGENTS.md, docs/decisions/), not kit reads.
// Signed difference: second minus first is +bytes(replies.md) in each tree; the entry and exceptions.md are shared.
// Both trees hold the same `ask` files, and the logs use paths the reader matches in either tree, so the data is reusable
// with either revision of the kit: the expected bytes come from the files on disk, not from constants.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/ask-replies");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "ask/SKILL.md";
const EXCEPTIONS = "ask/references/exceptions.md";
const REPLIES = "ask/references/replies.md";
const ROUTES = { first: [ENTRY, EXCEPTIONS], second: [ENTRY, EXCEPTIONS, REPLIES] };

/** Independent size: UTF-8 bytes of the file's text, cross-checked against the file system. */
function bytes(tree, rel) {
  const path = join(REPO, tree, rel);
  const size = Buffer.byteLength(readFileSync(path, "utf8"), "utf8");
  assert.equal(size, statSync(path).size, `${tree}/${rel} is valid UTF-8 of its stat size`);
  return size;
}

function replay(tree, log) {
  const out = spawnSync(process.execPath, [SCRIPT, "--json", "--skills", join(REPO, tree), log], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}

/** The reader's ask row for a route that reads `files`, each once. */
function expected(tree, files) {
  const entry = bytes(tree, ENTRY);
  const refs = files.filter((f) => f !== ENTRY);
  return {
    entryReads: files.includes(ENTRY) ? 1 : 0,
    entryBytes: files.includes(ENTRY) ? entry : 0,
    referenceReads: refs.length,
    referenceBytes: refs.reduce((t, f) => t + bytes(tree, f), 0),
    unresolved: 0,
    loadWeighted: files.length * entry,
  };
}

/** The kit files a saved log reads, in order, as "<skill>/<file>". */
function readsIn(log) {
  return readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => {
    const m = /^\$ cat \.agents\/skills\/(.+)$/.exec(line);
    assert.ok(m, `every line is a plain read of a public kit file: ${line}`);
    return m[1];
  });
}

const section = (text, heading) => {
  const start = text.indexOf(`## ${heading}`);
  assert.notEqual(start, -1, `has "${heading}"`);
  const end = text.indexOf("\n## ", start + 3);
  return text.slice(start, end === -1 ? undefined : end);
};

const total = (row) => row.entryBytes + row.referenceBytes;

test("AC-ask-4: the task-specific choices in both routes match the current source in each tree", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const replies = readFileSync(join(REPO, tree, REPLIES), "utf8");
    const steps = section(entry, "Steps");
    assert.match(steps, /\*\*Before an owner request\*\*, follow `references\/exceptions\.md`/, `${tree}: step 1 selects exceptions.md for both routes`);
    assert.match(steps, /\*\*Keep going\*\* on other safe work\. Never wait\./, `${tree}: an unanswered ask needs no further read`);
    assert.match(section(entry, "The message"), /If you don't answer: /, `${tree}: the message already says what happens without a reply`);
    assert.match(section(entry, "Replies"), /A reply to an ask came in\? Load `references\/replies\.md` now/, `${tree}: only a reply selects replies.md`);
    assert.match(section(entry, "References"), /\| `references\/replies\.md` \| A reply to an ask comes in:/, `${tree}: the References row agrees`);
    assert.match(replies, /Not for sending an ask or a progress message\./, `${tree}: replies.md is not part of sending`);
    assert.match(replies, /node \.agents\/skills\/ask\/scripts\/trust\.mjs --issue <n>/, `${tree}: the identity check is a command, not a kit read`);
    assert.match(replies, /check it answers the ask's current revision/, `${tree}: replies.md checks the revision`);
    assert.match(replies, /pick the work back up/, `${tree}: replies.md resumes the waiting work`);
  }
  const first = readsIn(join(EXAMPLES, "first.txt"));
  const second = readsIn(join(EXAMPLES, "second.txt"));
  assert.deepEqual(first, ROUTES.first);
  assert.deepEqual(second, ROUTES.second);
  assert.ok(!first.includes(REPLIES), "the unanswered route omits replies.md");
  assert.deepEqual(second.slice(0, first.length), first, "both routes share the same reads up to where they differ");
});

test("AC-ask-4: each saved route, replayed separately per skill tree, totals the actual UTF-8 sizes with zero unresolved reads", () => {
  for (const tree of TREES) {
    const rows = {};
    for (const [name, files] of Object.entries(ROUTES)) {
      const r = replay(tree, join(EXAMPLES, `${name}.txt`));
      assert.equal(r.files, 1);
      assert.deepEqual(r.skills.ask, expected(tree, files), `${tree} ${name}`);
      assert.deepEqual(r.totals, r.skills.ask, `${tree} ${name}: only ask is read`);
      assert.equal(r.skills.ask.unresolved, 0, `${tree} ${name}: zero unresolved reads`);
      assert.equal(total(r.skills.ask), files.reduce((t, f) => t + bytes(tree, f), 0), `${tree} ${name}: total is the sum of file sizes`);
      rows[name] = r.skills.ask;
    }
    assert.equal(rows.first.entryBytes, rows.second.entryBytes, `${tree}: both routes carry the same entry cost`);
    assert.equal(rows.first.referenceBytes, bytes(tree, EXCEPTIONS), `${tree}: both routes share exceptions.md`);
    assert.equal(total(rows.second) - total(rows.first), bytes(tree, REPLIES), `${tree}: the reply route adds exactly replies.md`);
    assert.ok(total(rows.second) - total(rows.first) > 0, `${tree}: the signed difference is positive`);
  }
});

test("AC-ask-4 catches: a reply route skipping replies.md, or counting only the entry file, does not match", () => {
  const dir = tmp("onrails-lean-replies-");
  const skipped = join(dir, "skipped.txt");
  put(dir, "skipped.txt", "$ cat .agents/skills/ask/SKILL.md\n$ cat .agents/skills/ask/references/exceptions.md\n");
  const entryOnly = join(dir, "entry-only.txt");
  put(dir, "entry-only.txt", "$ cat .agents/skills/ask/SKILL.md\n");
  for (const tree of TREES) {
    const want = expected(tree, ROUTES.second);
    const a = replay(tree, skipped).skills.ask;
    assert.notDeepEqual(a, want, `${tree}: skipping the conditional read is caught`);
    assert.equal(total(want) - total(a), bytes(tree, REPLIES));
    const b = replay(tree, entryOnly).skills.ask;
    assert.notDeepEqual(b, want, `${tree}: counting only the entry file is caught`);
    assert.equal(b.referenceBytes, 0);
  }
});
