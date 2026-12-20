// #3269 slice 3 (M1): the reading cost of a handoff from planning to a voice check. Two synthetic offline sessions, replayed
// with the existing readers scripts/lean/docs-entry-cost.mjs and scripts/lean/docs-reach.mjs against the real .agents/docs.
// They measure reading cost only: not startup context, not billed tokens, and no model call.
//
// Route explanation (the step that selects each file, current text on aimain):
// - index.txt: a session that opens only the docs index (.agents/docs/README.md) and stops there.
// - task.txt: an editor checks a draft against a speaker sample.
//   1. .agents/docs/README.md: the index row "Draft or edit text intended for people" selects writing-for-people.
//   2. writing-for-people/README.md: the entry. Step 2 "Load the voice" names references/voice.md, and its references
//      table loads voice.md for "Reading or editing a voice file" (a speaker's samples live in the voice file).
//   3. writing-for-people/references/voice.md, once.
//   references/blog.md is the nearby alternative: the entry loads it only when step 4 names a long post, so a voice check
//   never assumes a blog post.
// The expected bytes come from the files on disk, read here independently of the readers, never from constants.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const DOCS = join(REPO, ".agents/docs");
const COST = join(REPO, "scripts/lean/docs-entry-cost.mjs");
const REACH = join(REPO, "scripts/lean/docs-reach.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/index-writing-for-people");
const GUIDE = "writing-for-people";
const INDEX = "README.md";
const ENTRY = `${GUIDE}/README.md`;
const VOICE = `${GUIDE}/references/voice.md`;
const BLOG = `${GUIDE}/references/blog.md`;
const ROUTES = { index: [INDEX], task: [INDEX, ENTRY, VOICE] };
const SESSIONS = Object.keys(ROUTES).map((name) => join(EXAMPLES, `${name}.txt`));

/** Independent size: UTF-8 bytes of the file's text, cross-checked against the file system. */
function bytes(rel) {
  const path = join(DOCS, rel);
  const size = Buffer.byteLength(readFileSync(path, "utf8"), "utf8");
  assert.equal(size, statSync(path).size, `${rel} is valid UTF-8 of its stat size`);
  return size;
}

/** The docs files a saved log opens, in order, relative to .agents/docs. */
function readsIn(log) {
  return readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => {
    const m = /^\$ cat \.agents\/docs\/(.+)$/.exec(line);
    assert.ok(m, `every line is a plain read of a public kit doc: ${line}`);
    return m[1];
  });
}

function run(script, ...args) {
  const out = spawnSync(process.execPath, [script, "--json", "--docs", DOCS, ...args], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}
const cost = (...logs) => run(COST, ...logs);
const reach = (...logs) => run(REACH, "--map", `${GUIDE}=${GUIDE}`, ...logs);

/** What docs-entry-cost should report for one session that opens `files`, each in its own call. */
function expected(files) {
  const guide = files.filter((f) => f !== INDEX);
  const index = files.filter((f) => f === INDEX);
  return {
    guide: { reads: guide.length, bytes: guide.reduce((t, f) => t + bytes(f), 0), unresolved: 0 },
    index: { reads: index.length, bytes: index.length * bytes(INDEX) },
  };
}

test("AC-12-3: both saved sessions follow the current index and entry, and the voice check picks voice.md, not blog.md", () => {
  const index = readFileSync(join(DOCS, INDEX), "utf8");
  const entry = readFileSync(join(DOCS, ENTRY), "utf8");
  assert.match(index, /\| \[writing-for-people\]\(writing-for-people\/README\.md\) \| Draft or edit text intended for people\. \|/);
  assert.match(entry, /\*\*Load the voice\.\*\*[^\n]*`references\/voice\.md` explains each field/, "step 2 names voice.md");
  assert.match(entry, /\| `references\/voice\.md` \| Reading or editing a voice file/, "the table loads voice.md for a voice file");
  assert.match(entry, /\| `references\/blog\.md` \| Step 4 names a long post/, "blog.md waits for a long post");
  assert.match(readFileSync(join(DOCS, VOICE), "utf8"), /A voice for a real speaker adds that speaker's samples/);
  for (const [name, files] of Object.entries(ROUTES)) assert.deepEqual(readsIn(join(EXAMPLES, `${name}.txt`)), files, name);
});

test("AC-12-3: each session, priced on its own, counts the entry and voice reference in the guide and the index on its own row", () => {
  for (const [name, files] of Object.entries(ROUTES)) {
    const r = cost(join(EXAMPLES, `${name}.txt`));
    const want = expected(files);
    assert.equal(r.files, 1, name);
    assert.equal(r.calls, files.length, `${name}: one call per line`);
    assert.deepEqual(r.guides[GUIDE], want.guide, name);
    assert.deepEqual(r.totals, want.guide, `${name}: only ${GUIDE} is read, and the index stays out of the guide total`);
    assert.deepEqual(r.index, want.index, name);
    assert.equal(r.skillReads, 0, name);
    for (const [g, row] of Object.entries(r.guides)) if (g !== GUIDE) assert.deepEqual(row, { reads: 0, bytes: 0, unresolved: 0 }, `${name}: ${g}`);
  }
  const index = cost(SESSIONS[0]);
  assert.deepEqual(index.totals, { reads: 0, bytes: 0, unresolved: 0 }, "the index alone prices no guide");
  const task = cost(SESSIONS[1]);
  assert.equal(task.totals.bytes, bytes(ENTRY) + bytes(VOICE), "the handoff adds the entry and voice.md");
  assert.equal(task.index.bytes, index.index.bytes, "both sessions carry the same index cost");
});

test("AC-12-3: the two sessions together keep the guide, index and skill totals distinct, and docs-reach counts one session reaching the guide", () => {
  const both = cost(...SESSIONS);
  assert.equal(both.files, 2);
  assert.equal(both.calls, 4);
  assert.deepEqual(both.totals, { reads: 2, bytes: bytes(ENTRY) + bytes(VOICE), unresolved: 0 });
  assert.deepEqual(both.index, { reads: 2, bytes: 2 * bytes(INDEX) });
  assert.equal(both.skillReads, 0);
  const r = reach(...SESSIONS);
  assert.equal(r.sessions, 2, "one log file is one session");
  assert.deepEqual(r.pairs, [{ skill: GUIDE, guide: GUIDE, reached: 1, reads: 2, indexOnly: 0 }]);
  assert.deepEqual(reach(SESSIONS[0]).pairs[0], { skill: GUIDE, guide: GUIDE, reached: 0, reads: 0, indexOnly: 0 }, "the docs index is not a guide read");
});

test("AC-12-3 catches: an index counted as a guide, a lost repeated call, or the wrong reference or guide does not match", () => {
  const want = expected(ROUTES.task);
  const dir = tmp("onrails-lean-compact-writing-");
  const variant = (name, lines) => {
    put(dir, `${name}.txt`, `${lines.map((l) => `$ cat .agents/docs/${l}`).join("\n")}\n`);
    return cost(join(dir, `${name}.txt`));
  };
  // Counting the index as a guide: the guide total would then hold the index bytes too.
  const task = cost(SESSIONS[1]);
  assert.notEqual(task.totals.bytes, want.guide.bytes + bytes(INDEX), "the index bytes are not in the guide total");
  assert.equal(task.totals.reads, 2, "the index read is not a guide read");
  // A repeated call, in its own call, counts again; collapsing it would lose a read.
  const repeated = variant("repeated", [INDEX, ENTRY, VOICE, VOICE]);
  assert.notDeepEqual(repeated.guides[GUIDE], want.guide);
  assert.deepEqual(repeated.guides[GUIDE], { reads: 3, bytes: bytes(ENTRY) + 2 * bytes(VOICE), unresolved: 0 });
  // The nearby alternative: assuming a blog post prices blog.md instead of voice.md.
  const blog = variant("blog", [INDEX, ENTRY, BLOG]);
  assert.notDeepEqual(blog.guides[GUIDE], want.guide);
  assert.equal(blog.guides[GUIDE].bytes, bytes(ENTRY) + bytes(BLOG));
  // The wrong guide: another guide's entry carries the cost, and writing-for-people gets none of it.
  const other = variant("other", [INDEX, "figures/README.md", VOICE]);
  assert.notDeepEqual(other.guides[GUIDE], want.guide);
  assert.deepEqual(other.guides.figures, { reads: 1, bytes: bytes("figures/README.md"), unresolved: 0 });
  // A path outside the inventory is unresolved, never priced.
  const missing = variant("missing", [INDEX, ENTRY, `${GUIDE}/references/no-such-voice.md`]);
  assert.equal(missing.guides[GUIDE].unresolved, 1);
  assert.notDeepEqual(missing.guides[GUIDE], want.guide);
});
