// #3268 slice 3 (M1): the price of performance guidance for media. Two saved offline sessions, replayed with the
// existing readers scripts/lean/docs-entry-cost.mjs and scripts/lean/docs-reach.mjs against the kit's .agents/docs
// folder. Synthetic loop logs, not measured sessions; no model call, no network. These measure reading cost only.
//
// - index.txt, the nearby alternative: a session opens only the docs index (.agents/docs/README.md) and stops there.
// - task.txt, the case: a reviewer checks a media-heavy screen. It opens the index, whose web-performance row ("Review
//   performance for heavy pages, media or 3D.") routes to `web-performance/README.md`, and opens that guide once. Image
//   alt text could tempt a read of the accessibility guide, but the a11y row is for accessibility of a screen, form or
//   interaction, so it is never read or priced here; seo is not opened either.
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
const EXAMPLES = join(REPO, "scripts/lean/examples/index-web-performance");
const INDEX = "README.md";
const PERF = "web-performance/README.md";
const A11Y = "a11y/README.md";
const GUIDE = "web-performance";
const SESSIONS = { index: [INDEX], task: [INDEX, PERF] };
const ZERO = { reads: 0, bytes: 0, unresolved: 0 };
const MAPS = ["--map", "web-performance=web-performance", "--map", "a11y=a11y"];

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
  const out = spawnSync(process.execPath, [REACH, "--json", "--docs", DOCS, ...MAPS, ...logs], { encoding: "utf8", env: safeEnv() });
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

/** The reader's web-performance row, index row and call count for a session that reads `files`, each once. */
function expected(files) {
  const guide = files.filter((f) => f !== INDEX);
  return {
    calls: files.length,
    perf: { reads: guide.length, bytes: guide.reduce((t, f) => t + bytes(f), 0), unresolved: 0 },
    index: files.includes(INDEX) ? { reads: 1, bytes: bytes(INDEX) } : { reads: 0, bytes: 0 },
  };
}

const log = (name) => join(EXAMPLES, `${name}.txt`);

test("AC-12-3: both saved sessions follow the current index: its web-performance row routes media, a11y is another task", () => {
  const index = readFileSync(join(DOCS, INDEX), "utf8");
  assert.match(index, /^\| \[web-performance\]\(web-performance\/README\.md\) \| Review performance for heavy pages, media or 3D\. \|$/m, "the index routes media-heavy screens to the performance guide");
  assert.match(index, /^\| \[a11y\]\(a11y\/README\.md\) \| Review accessibility for a screen, form or interaction\. \|$/m, "a11y is routed for accessibility only");
  assert.deepEqual(readsIn(log("index")), SESSIONS.index);
  assert.deepEqual(readsIn(log("task")), SESSIONS.task);
});

test("AC-12-3: only the performance guide contributes guide bytes; the index stays on its own row", () => {
  const results = {};
  for (const [name, files] of Object.entries(SESSIONS)) {
    const r = cost(log(name));
    const want = expected(files);
    assert.equal(r.files, 1, name);
    assert.equal(r.calls, want.calls, `${name}: every call is kept`);
    assert.deepEqual(r.guides[GUIDE], want.perf, `${name}: web-performance row`);
    assert.deepEqual(r.guides.a11y, ZERO, `${name}: the accessibility guide is not charged`);
    assert.deepEqual(r.index, want.index, `${name}: index row`);
    assert.deepEqual(r.totals, want.perf, `${name}: only web-performance is a guide here; the index stays outside the guide total`);
    assert.equal(r.skillReads, 0, `${name}: no skill file is read`);
    for (const [guide, row] of Object.entries(r.guides)) if (guide !== GUIDE) assert.deepEqual(row, ZERO, `${name}: ${guide} untouched`);
    results[name] = r;
  }
  // The index-only session prices no guide at all; the task adds exactly the performance guide, and the index costs the same.
  assert.deepEqual(results.index.totals, ZERO);
  assert.deepEqual(results.task.index, results.index.index);
  assert.equal(results.task.totals.bytes - results.index.totals.bytes, bytes(PERF));
  assert.equal(results.task.totals.unresolved + results.index.totals.unresolved, 0, "zero unresolved reads");
  // Accessibility guidance is not assumed: none of a11y's bytes are in the task's guide total.
  assert.notEqual(results.task.totals.bytes, bytes(PERF) + bytes(A11Y));
  // Both sessions read together keep the guide, index and skill totals distinct and add up per session.
  const both = cost(EXAMPLES);
  assert.equal(both.files, 2);
  assert.equal(both.calls, 3);
  assert.deepEqual(both.index, { reads: 2, bytes: 2 * bytes(INDEX) });
  assert.deepEqual(both.totals, results.task.totals);
  assert.deepEqual(both.guides.a11y, ZERO);
  assert.equal(both.skillReads, 0);
});

test("AC-12-3: one of the two sessions reaches the performance guide with one read; none reaches a11y; the index alone reaches nothing", () => {
  const pairs = (perf, a11y) => [
    { skill: GUIDE, guide: GUIDE, ...perf, indexOnly: 0 },
    { skill: "a11y", guide: "a11y", reached: 0, reads: 0, indexOnly: 0, ...a11y },
  ];
  assert.deepEqual(reach(log("index"), log("task")), { sessions: 2, pairs: pairs({ reached: 1, reads: 1 }, {}) });
  assert.deepEqual(reach(log("index")), { sessions: 1, pairs: pairs({ reached: 0, reads: 0 }, {}) });
  assert.deepEqual(reach(EXAMPLES), reach(log("index"), log("task")), "the folder gives the same counts as its files");
});

test("AC-12-3 catches: counting the index as a guide, losing a repeated call, or pricing the wrong guide", () => {
  const dir = tmp("onrails-lean-web-performance-");
  const want = expected(SESSIONS.task);
  const variant = (name, lines) => {
    put(dir, `${name}.txt`, `${lines.map((f) => `$ cat .agents/docs/${f}`).join("\n")}\n`);
    return cost(join(dir, `${name}.txt`));
  };
  // The index logged where the guide belongs: it lands on the index row, never in the performance guide total.
  const asIndex = variant("as-index", [INDEX, INDEX]);
  assert.deepEqual(asIndex.index, { reads: 2, bytes: 2 * bytes(INDEX) });
  assert.deepEqual(asIndex.guides[GUIDE], ZERO);
  assert.deepEqual(asIndex.totals, ZERO);
  assert.notDeepEqual(asIndex.guides[GUIDE], want.perf);
  // A repeated guide read is two calls, and each one is priced: the reader never folds them into one.
  const repeated = variant("repeated", [INDEX, PERF, PERF]);
  assert.equal(repeated.calls, 3);
  assert.deepEqual(repeated.guides[GUIDE], { reads: 2, bytes: 2 * bytes(PERF), unresolved: 0 });
  assert.notDeepEqual(repeated.guides[GUIDE], want.perf);
  // The accessibility guide priced in place of the performance guide is visible: a different row and a different size.
  assert.notEqual(bytes(A11Y), bytes(PERF), "the two guides differ in size, so a swap is visible");
  const wrong = variant("wrong", [INDEX, A11Y]);
  assert.deepEqual(wrong.guides.a11y, { reads: 1, bytes: bytes(A11Y), unresolved: 0 });
  assert.deepEqual(wrong.guides[GUIDE], ZERO);
  assert.notDeepEqual(wrong.totals, want.perf);
  // A misspelled performance file is unresolved, never priced as the guide.
  const missing = variant("missing", [INDEX, "web-performance/readme.md"]);
  assert.deepEqual(missing.guides[GUIDE], { reads: 0, bytes: 0, unresolved: 1 });
});
