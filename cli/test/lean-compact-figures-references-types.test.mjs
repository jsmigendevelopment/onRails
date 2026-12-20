// #3270 slice 2 (M1): the reading cost of revisiting the figure type. Two saved offline sessions, replayed with the
// existing readers scripts/lean/docs-entry-cost.mjs (bytes per guide, index apart) and scripts/lean/docs-reach.mjs
// (sessions that reach the guide) against the kit's own .agents/docs. Synthetic loop logs, not measured sessions; no
// model call. Reading cost only.
//
// - index.txt: one session opens only the docs index (.agents/docs/README.md) and stops.
// - task.txt: a separate session opens the index, follows its figures row to figures/README.md once, then, by step 2
//   ("Pick the form ... in `references/types.md`"), opens figures/references/types.md, and opens it again in a second,
//   separate call when the diagram choice is revisited.
// Expected bytes come from the files on disk (UTF-8 length, cross-checked against stat), never from constants.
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
const EXAMPLES = join(REPO, "scripts/lean/examples/index-figures-references-types");
const INDEX_LOG = join(EXAMPLES, "index.txt");
const TASK_LOG = join(EXAMPLES, "task.txt");
const INDEX = "README.md";
const GUIDE = "figures/README.md";
const TYPES = "figures/references/types.md";
const ZERO = { reads: 0, bytes: 0, unresolved: 0 };

/** Independent size: UTF-8 bytes of the file's text, cross-checked against the file system. */
function bytes(rel) {
  const path = join(DOCS, rel);
  const size = Buffer.byteLength(readFileSync(path, "utf8"), "utf8");
  assert.equal(size, statSync(path).size, `${rel} is valid UTF-8 of its stat size`);
  return size;
}

function run(script, args) {
  const out = spawnSync(process.execPath, [script, "--json", "--docs", DOCS, ...args], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}
const cost = (...logs) => run(COST, logs);
const reach = (...logs) => run(REACH, ["--map", "figures=figures", ...logs]);

/** The docs files a saved log opens, in order, one per call; every call is a plain read of a docs file. */
function readsIn(log) {
  return readFileSync(log, "utf8").split("\n").filter((l) => l.startsWith("$ ")).map((line) => {
    const m = /^\$ cat \.agents\/docs\/(\S+)$/.exec(line);
    assert.ok(m, `every call is a plain read of a docs file: ${line}`);
    return m[1];
  });
}

/** Every guide except figures stays at zero. */
function othersZero(r) {
  for (const [name, row] of Object.entries(r.guides)) if (name !== "figures") assert.deepEqual(row, ZERO, name);
}

test("AC-12-2: the saved route follows the current docs: the index selects figures, step 2 selects types.md", () => {
  const index = readFileSync(join(DOCS, INDEX), "utf8");
  assert.match(index, /\| \[figures\]\(figures\/README\.md\) \| Create or review an explanatory figure\. \|/);
  const guide = readFileSync(join(DOCS, GUIDE), "utf8");
  assert.match(guide, /\*\*Pick the form\.\*\* Match the question to a form in `references\/types\.md`/);
  assert.deepEqual(readsIn(INDEX_LOG), [INDEX]);
  assert.deepEqual(readsIn(TASK_LOG), [INDEX, GUIDE, TYPES, TYPES]);
});

test("AC-12-2: the index-only session prices the index on its own row and no guide", () => {
  const r = cost(INDEX_LOG);
  assert.equal(r.files, 1);
  assert.equal(r.calls, 1);
  assert.deepEqual(r.index, { reads: 1, bytes: bytes(INDEX) });
  assert.deepEqual(r.totals, ZERO, "the index is never counted as a guide");
  othersZero(r);
  assert.equal(r.skillReads, 0);
});

test("AC-12-2: the revisiting session counts both type reads, the guide once, and keeps index bytes apart", () => {
  const r = cost(TASK_LOG);
  const figures = { reads: 3, bytes: bytes(GUIDE) + 2 * bytes(TYPES), unresolved: 0 };
  assert.equal(r.files, 1);
  assert.equal(r.calls, 4);
  assert.deepEqual(r.guides.figures, figures);
  assert.deepEqual(r.totals, figures, "only figures is read; the index stays out of the guide total");
  assert.deepEqual(r.index, { reads: 1, bytes: bytes(INDEX) });
  othersZero(r);
  assert.equal(r.skillReads, 0);
  // The extra reading the revisit adds over the index-only session: the guide plus types.md twice.
  const base = cost(INDEX_LOG);
  assert.equal(r.totals.bytes + r.index.bytes - (base.totals.bytes + base.index.bytes), bytes(GUIDE) + 2 * bytes(TYPES));
});

test("AC-12-2: across both sessions only one reaches the guide, with three guide reads and zero unresolved", () => {
  const r = reach(INDEX_LOG, TASK_LOG);
  assert.deepEqual(r, { sessions: 2, pairs: [{ skill: "figures", guide: "figures", reached: 1, reads: 3, indexOnly: 0 }] });
  const both = cost(INDEX_LOG, TASK_LOG);
  assert.equal(both.files, 2);
  assert.deepEqual(both.guides.figures, { reads: 3, bytes: bytes(GUIDE) + 2 * bytes(TYPES), unresolved: 0 });
  assert.deepEqual(both.index, { reads: 2, bytes: 2 * bytes(INDEX) });
  assert.equal(both.totals.unresolved, 0);
  assert.deepEqual(reach(EXAMPLES), r, "the folder reads the same as its two files");
});

test("AC-12-2 nearby alternative: a single type read in the same shape counts one fewer read and one types.md fewer", () => {
  const dir = tmp("onrails-lean-figures-types-");
  put(dir, "once.txt", "$ cat .agents/docs/README.md\n$ cat .agents/docs/figures/README.md\n$ cat .agents/docs/figures/references/types.md\n");
  const once = cost(join(dir, "once.txt"));
  const task = cost(TASK_LOG);
  assert.deepEqual(once.guides.figures, { reads: 2, bytes: bytes(GUIDE) + bytes(TYPES), unresolved: 0 });
  assert.equal(task.totals.bytes - once.totals.bytes, bytes(TYPES));
  assert.deepEqual(reach(join(dir, "once.txt")).pairs[0], { skill: "figures", guide: "figures", reached: 1, reads: 2, indexOnly: 0 });
});

test("AC-12-2 catches: an index counted as a guide, a lost repeated call, or the wrong guide file priced", () => {
  const want = cost(TASK_LOG).guides.figures;
  const dir = tmp("onrails-lean-figures-types-");
  // Lost repeated call: both type reads folded into one call count once.
  put(dir, "folded.txt", "$ cat .agents/docs/README.md\n$ cat .agents/docs/figures/README.md\n$ cat .agents/docs/figures/references/types.md .agents/docs/figures/references/types.md\n");
  const folded = cost(join(dir, "folded.txt")).guides.figures;
  assert.notDeepEqual(folded, want);
  assert.equal(folded.reads, 2);
  // Wrong guide file: spec.md in place of types.md is priced at its own, different size.
  assert.notEqual(bytes("figures/references/spec.md"), bytes(TYPES));
  put(dir, "wrong.txt", "$ cat .agents/docs/README.md\n$ cat .agents/docs/figures/README.md\n$ cat .agents/docs/figures/references/spec.md\n$ cat .agents/docs/figures/references/spec.md\n");
  const wrong = cost(join(dir, "wrong.txt")).guides.figures;
  assert.equal(wrong.reads, 3);
  assert.notEqual(wrong.bytes, want.bytes);
  // Index counted as a guide: the index-only session would then reach a guide or carry guide bytes; it does neither.
  const idx = cost(INDEX_LOG);
  assert.notEqual(idx.index.bytes, 0);
  assert.equal(idx.totals.bytes, 0);
  assert.equal(reach(INDEX_LOG).pairs[0].reached, 0);
  // A guide file that is not in the docs folder is unresolved, never priced.
  put(dir, "missing.txt", "$ cat .agents/docs/figures/references/typess.md\n");
  assert.deepEqual(cost(join(dir, "missing.txt")).guides.figures, { reads: 0, bytes: 0, unresolved: 1 });
});
