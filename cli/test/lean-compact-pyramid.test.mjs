// #3269 slice 1 (M1): the price of the handoff to a slicing review. Two saved offline sessions, replayed with the
// existing readers scripts/lean/docs-entry-cost.mjs and scripts/lean/docs-reach.mjs against the kit's .agents/docs
// folder. Synthetic loop logs, not measured sessions; no model call, no network. These measure reading cost only.
//
// - index.txt, the nearby alternative: a session opens only the docs index (.agents/docs/README.md) and stops there.
// - task.txt, the case: a planner checks whether a step is thin enough. It opens the index, follows its pyramid row to
//   `pyramid/README.md` (the entry), and that entry's References table selects `references/slicing.md` for "a step
//   won't pass the thin test". Re-planning at a gate is `references/pass-gate.md`'s row, a different task, so it is
//   never read and never priced here.
// Expected sizes come from the files on disk (UTF-8 bytes, cross-checked against stat), never from constants, so the
// data stays valid when a guide is edited.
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
const EXAMPLES = join(REPO, "scripts/lean/examples/index-pyramid");
const INDEX = "README.md";
const ENTRY = "pyramid/README.md";
const SLICING = "pyramid/references/slicing.md";
const GATE = "pyramid/references/pass-gate.md";
const SESSIONS = { index: [INDEX], task: [INDEX, ENTRY, SLICING] };
const ZERO = { reads: 0, bytes: 0, unresolved: 0 };

/** Independent size: UTF-8 bytes of the file's text, cross-checked against the file system. */
function bytes(rel) {
  const path = join(DOCS, rel);
  const size = Buffer.byteLength(readFileSync(path, "utf8"), "utf8");
  assert.equal(size, statSync(path).size, `${rel} is valid UTF-8 of its stat size`);
  return size;
}

function cost(...logs) {
  const out = spawnSync(process.execPath, [COST, "--json", "--docs", DOCS, ...logs], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}

function reach(...logs) {
  const out = spawnSync(process.execPath, [REACH, "--json", "--docs", DOCS, "--map", "pyramid=pyramid", ...logs], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}

/** The docs files a saved log reads, in order, relative to .agents/docs. */
function readsIn(log) {
  return readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => {
    const m = /^\$ cat \.agents\/docs\/(.+)$/.exec(line);
    assert.ok(m, `every line is a plain read of a public kit docs file: ${line}`);
    return m[1];
  });
}

/** The reader's pyramid row, index row and call count for a session that reads `files`, each once. */
function expected(files) {
  const guide = files.filter((f) => f !== INDEX);
  return {
    calls: files.length,
    pyramid: { reads: guide.length, bytes: guide.reduce((t, f) => t + bytes(f), 0), unresolved: 0 },
    index: files.includes(INDEX) ? { reads: 1, bytes: bytes(INDEX) } : { reads: 0, bytes: 0 },
  };
}

const log = (name) => join(EXAMPLES, `${name}.txt`);

test("AC-12-1: both saved sessions follow the current source: index row, then the entry's slicing row, never pass-gate.md", () => {
  assert.match(readFileSync(join(DOCS, INDEX), "utf8"), /^\| \[pyramid\]\(pyramid\/README\.md\) \| Plan or slice .*check whether a plan is thin enough\. \|$/m, "the index routes thickness checks to the pyramid entry");
  const entry = readFileSync(join(DOCS, ENTRY), "utf8");
  assert.match(entry, /^\| `references\/slicing\.md` \| Cutting a slice into steps, a step won't pass the thin test, /m, "the entry selects slicing.md for a step's thickness");
  assert.match(entry, /^\| `references\/pass-gate\.md` \| Every issue in the current pass is merged, or you're re-planning at a gate\. \|$/m, "pass-gate.md is selected only at a gate");
  assert.deepEqual(readsIn(log("index")), SESSIONS.index);
  assert.deepEqual(readsIn(log("task")), SESSIONS.task);
});

test("AC-12-1: the pyramid entry and its slicing reference both count toward the estimate, with the index on its own row", () => {
  const results = {};
  for (const [name, files] of Object.entries(SESSIONS)) {
    const r = cost(log(name));
    const want = expected(files);
    assert.equal(r.files, 1, name);
    assert.equal(r.calls, want.calls, `${name}: every call is kept`);
    assert.deepEqual(r.guides.pyramid, want.pyramid, `${name}: pyramid row`);
    assert.deepEqual(r.index, want.index, `${name}: index row`);
    assert.deepEqual(r.totals, want.pyramid, `${name}: only pyramid is a guide here; the index stays outside the guide total`);
    assert.equal(r.skillReads, 0, `${name}: no skill file is read`);
    for (const [guide, row] of Object.entries(r.guides)) if (guide !== "pyramid") assert.deepEqual(row, ZERO, `${name}: ${guide} untouched`);
    results[name] = r;
  }
  // The index-only session prices no guide at all; the task adds exactly the entry plus slicing.md, and the index is
  // the same cost in both.
  assert.deepEqual(results.index.totals, ZERO);
  assert.deepEqual(results.task.index, results.index.index);
  assert.equal(results.task.totals.bytes - results.index.totals.bytes, bytes(ENTRY) + bytes(SLICING));
  assert.ok(results.task.totals.bytes > bytes(ENTRY) && results.task.totals.bytes > bytes(SLICING), "both files contribute");
  assert.equal(results.task.totals.unresolved + results.index.totals.unresolved, 0, "zero unresolved reads");
  // Both sessions read together keep the guide, index and skill totals distinct and add up per session.
  const both = cost(EXAMPLES);
  assert.equal(both.files, 2);
  assert.equal(both.calls, 4);
  assert.deepEqual(both.index, { reads: 2, bytes: 2 * bytes(INDEX) });
  assert.deepEqual(both.totals, results.task.totals);
  assert.equal(both.skillReads, 0);
});

test("AC-12-1: one of the two sessions reaches the pyramid guide, with two guide reads; the index alone reaches nothing", () => {
  assert.deepEqual(reach(log("index"), log("task")), {
    sessions: 2,
    pairs: [{ skill: "pyramid", guide: "pyramid", reached: 1, reads: 2, indexOnly: 0 }],
  });
  assert.deepEqual(reach(log("index")).pairs[0], { skill: "pyramid", guide: "pyramid", reached: 0, reads: 0, indexOnly: 0 });
  assert.deepEqual(reach(EXAMPLES), reach(log("index"), log("task")), "the folder gives the same counts as its files");
});

test("AC-12-1 catches: counting the index as a guide, losing a repeated call, or pricing the wrong guide", () => {
  const dir = tmp("onrails-lean-pyramid-");
  const want = expected(SESSIONS.task);
  const variant = (name, lines) => {
    put(dir, `${name}.txt`, `${lines.map((f) => `$ cat .agents/docs/${f}`).join("\n")}\n`);
    return cost(join(dir, `${name}.txt`));
  };
  // The index logged where the entry belongs: it lands on the index row, never in the pyramid guide total.
  const asIndex = variant("as-index", [INDEX, INDEX, SLICING]);
  assert.deepEqual(asIndex.index, { reads: 2, bytes: 2 * bytes(INDEX) });
  assert.deepEqual(asIndex.guides.pyramid, { reads: 1, bytes: bytes(SLICING), unresolved: 0 });
  assert.notDeepEqual(asIndex.guides.pyramid, want.pyramid);
  // A repeated slicing read is two calls, and each one is priced: the reader never folds them into one.
  const repeated = variant("repeated", [INDEX, ENTRY, SLICING, SLICING]);
  assert.equal(repeated.calls, 4);
  assert.deepEqual(repeated.guides.pyramid, { reads: 3, bytes: bytes(ENTRY) + 2 * bytes(SLICING), unresolved: 0 });
  assert.notDeepEqual(repeated.guides.pyramid, want.pyramid);
  // pass-gate.md priced in place of slicing.md, or the wrong guide's entry, does not match the slicing handoff.
  assert.notEqual(bytes(GATE), bytes(SLICING), "the two references differ in size, so a swap is visible");
  const gate = variant("gate", [INDEX, ENTRY, GATE]);
  assert.deepEqual(gate.guides.pyramid, { reads: 2, bytes: bytes(ENTRY) + bytes(GATE), unresolved: 0 });
  assert.notDeepEqual(gate.guides.pyramid, want.pyramid);
  const other = variant("other", [INDEX, "figures/README.md", SLICING]);
  assert.equal(other.guides.figures.reads, 1);
  assert.notDeepEqual(other.guides.pyramid, want.pyramid);
});
