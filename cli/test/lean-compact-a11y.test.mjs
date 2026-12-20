// #3268 slice 1 (M1): the price of a form accessibility review. Two saved offline sessions, replayed with the existing
// readers scripts/lean/docs-entry-cost.mjs and scripts/lean/docs-reach.mjs against the kit's .agents/docs folder.
// Synthetic loop logs, not measured sessions; no model call, no network. These measure reading cost only.
//
// - index.txt, the nearby alternative: a session opens only the docs index (.agents/docs/README.md) and stops there.
// - task.txt, the case: a reviewer checks a form with keyboard input. It opens the index, follows its a11y row
//   ("Review accessibility for a screen, form or interaction.") to `a11y/README.md` once, whose keyboard and form-error
//   rules cover the review. Search discovery is the seo row's job, so the discovery guide is never read or priced here.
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
const EXAMPLES = join(REPO, "scripts/lean/examples/index-a11y");
const INDEX = "README.md";
const GUIDE = "a11y/README.md";
const DISCOVERY = "seo/README.md";
const SESSIONS = { index: [INDEX], task: [INDEX, GUIDE] };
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
  const out = spawnSync(process.execPath, [REACH, "--json", "--docs", DOCS, "--map", "a11y=a11y", "--map", "seo=seo", ...logs], { encoding: "utf8", env: safeEnv() });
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

/** The reader's a11y row, index row and call count for a session that reads `files`, each once. */
function expected(files) {
  const guide = files.filter((f) => f !== INDEX);
  return {
    calls: files.length,
    a11y: { reads: guide.length, bytes: guide.reduce((t, f) => t + bytes(f), 0), unresolved: 0 },
    index: files.includes(INDEX) ? { reads: 1, bytes: bytes(INDEX) } : { reads: 0, bytes: 0 },
  };
}

const log = (name) => join(EXAMPLES, `${name}.txt`);

test("AC-12-1: both saved sessions follow the current source: the index's a11y row, the guide opened once, no seo", () => {
  const index = readFileSync(join(DOCS, INDEX), "utf8");
  assert.match(index, /^\| \[a11y\]\(a11y\/README\.md\) \| Review accessibility for a screen, form or interaction\. \|$/m, "the index routes a form review to the a11y guide");
  assert.match(index, /^\| \[seo\]\(seo\/README\.md\) \| Review a public page for search discovery\. \|$/m, "discovery has its own row, not this task's");
  const guide = readFileSync(join(DOCS, GUIDE), "utf8");
  assert.match(guide, /Everything works with the keyboard\./, "the guide covers keyboard use");
  assert.match(guide, /Form errors name the field and help fix it\./, "the guide covers form errors");
  assert.deepEqual(readsIn(log("index")), SESSIONS.index);
  assert.deepEqual(readsIn(log("task")), SESSIONS.task);
});

test("AC-12-1: the accessibility guide is charged once by its own bytes, with the index on its own row", () => {
  const results = {};
  for (const [name, files] of Object.entries(SESSIONS)) {
    const r = cost(log(name));
    const want = expected(files);
    assert.equal(r.files, 1, name);
    assert.equal(r.calls, want.calls, `${name}: every call is kept`);
    assert.deepEqual(r.guides.a11y, want.a11y, `${name}: a11y row`);
    assert.deepEqual(r.index, want.index, `${name}: index row`);
    assert.deepEqual(r.totals, want.a11y, `${name}: only a11y is a guide here; the index stays outside the guide total`);
    assert.equal(r.skillReads, 0, `${name}: no skill file is read`);
    for (const [guide, row] of Object.entries(r.guides)) if (guide !== "a11y") assert.deepEqual(row, ZERO, `${name}: ${guide} untouched`);
    results[name] = r;
  }
  // The index-only session prices no guide at all; the task adds exactly the a11y guide, once, and the index is the
  // same cost in both.
  assert.deepEqual(results.index.totals, ZERO);
  assert.deepEqual(results.task.index, results.index.index);
  assert.deepEqual(results.task.guides.a11y, { reads: 1, bytes: bytes(GUIDE), unresolved: 0 });
  assert.equal(results.task.totals.bytes - results.index.totals.bytes, bytes(GUIDE));
  assert.equal(results.task.totals.unresolved + results.index.totals.unresolved, 0, "zero unresolved reads");
  // No discovery guide is charged: the seo row stays at zero and none of its bytes are in the total.
  assert.deepEqual(results.task.guides.seo, ZERO);
  assert.notEqual(results.task.totals.bytes, bytes(GUIDE) + bytes(DISCOVERY));
  // Both sessions read together keep the guide, index and skill totals distinct and add up per session.
  const both = cost(EXAMPLES);
  assert.equal(both.files, 2);
  assert.equal(both.calls, 3);
  assert.deepEqual(both.index, { reads: 2, bytes: 2 * bytes(INDEX) });
  assert.deepEqual(both.totals, results.task.totals);
  assert.equal(both.skillReads, 0);
});

test("AC-12-1: one of the two sessions reaches the a11y guide, with one guide read; neither reaches seo", () => {
  assert.deepEqual(reach(log("index"), log("task")), {
    sessions: 2,
    pairs: [
      { skill: "a11y", guide: "a11y", reached: 1, reads: 1, indexOnly: 0 },
      { skill: "seo", guide: "seo", reached: 0, reads: 0, indexOnly: 0 },
    ],
  });
  assert.deepEqual(reach(log("index")).pairs[0], { skill: "a11y", guide: "a11y", reached: 0, reads: 0, indexOnly: 0 });
  assert.deepEqual(reach(EXAMPLES), reach(log("index"), log("task")), "the folder gives the same counts as its files");
});

test("AC-12-1 catches: counting the index as a guide, losing a repeated call, or pricing the wrong guide", () => {
  const dir = tmp("onrails-lean-a11y-");
  const want = expected(SESSIONS.task);
  const variant = (name, lines) => {
    put(dir, `${name}.txt`, `${lines.map((f) => `$ cat .agents/docs/${f}`).join("\n")}\n`);
    return cost(join(dir, `${name}.txt`));
  };
  // The index logged where the guide belongs: it lands on the index row, never in the a11y guide total.
  const asIndex = variant("as-index", [INDEX, INDEX]);
  assert.deepEqual(asIndex.index, { reads: 2, bytes: 2 * bytes(INDEX) });
  assert.deepEqual(asIndex.guides.a11y, ZERO);
  assert.deepEqual(asIndex.totals, ZERO);
  assert.notDeepEqual(asIndex.guides.a11y, want.a11y);
  // A repeated guide read is two calls, and each one is priced: the reader never folds them into one.
  const repeated = variant("repeated", [INDEX, GUIDE, GUIDE]);
  assert.equal(repeated.calls, 3);
  assert.deepEqual(repeated.guides.a11y, { reads: 2, bytes: 2 * bytes(GUIDE), unresolved: 0 });
  assert.notDeepEqual(repeated.guides.a11y, want.a11y);
  // The discovery guide priced in place of the accessibility guide does not match the form review.
  assert.notEqual(bytes(DISCOVERY), bytes(GUIDE), "the two guides differ in size, so a swap is visible");
  const wrong = variant("wrong", [INDEX, DISCOVERY]);
  assert.deepEqual(wrong.guides.seo, { reads: 1, bytes: bytes(DISCOVERY), unresolved: 0 });
  assert.deepEqual(wrong.guides.a11y, ZERO);
  assert.notDeepEqual(wrong.totals, want.a11y);
});
