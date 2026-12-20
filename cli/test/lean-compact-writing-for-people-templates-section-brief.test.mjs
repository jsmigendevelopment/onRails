// #3270 slice 3: the reading cost of returning to a section brief. Two saved synthetic sessions under
// scripts/lean/examples/index-writing-for-people-templates-section-brief: index.txt opens only the docs index; task.txt
// opens the index, the writing-for-people guide once, then templates/section-brief.md twice in separate calls. The
// unchanged readers docs-entry-cost.mjs (bytes) and docs-reach.mjs (sessions) price them against the kit's own docs
// folder, and every expected number is computed here from the files' UTF-8 bytes. Offline; reading cost only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const DOCS = join(REPO, ".agents/docs");
const EXAMPLES = join(REPO, "scripts/lean/examples/index-writing-for-people-templates-section-brief");
const INDEX_LOG = join(EXAMPLES, "index.txt");
const TASK_LOG = join(EXAMPLES, "task.txt");
const COST = join(REPO, "scripts/lean/docs-entry-cost.mjs");
const REACH = join(REPO, "scripts/lean/docs-reach.mjs");
const GUIDE = "writing-for-people";
const BRIEF = `${GUIDE}/templates/section-brief.md`;

/** UTF-8 bytes of a docs file, read here and independent of the readers' own inventory. */
const bytes = (rel) => Buffer.byteLength(readFileSync(join(DOCS, rel), "utf8"), "utf8");
const INDEX_B = bytes("README.md");
const README_B = bytes(`${GUIDE}/README.md`);
const BRIEF_B = bytes(BRIEF);

const node = (script, args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: safeEnv() });
function cost(...logs) {
  const res = node(COST, ["--json", "--docs", DOCS, ...logs]);
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(res.stdout);
}
function reach(...logs) {
  const res = node(REACH, ["--json", "--docs", DOCS, "--map", `${GUIDE}=${GUIDE}`, ...logs]);
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(res.stdout);
}
/** A one-session plain loop log in a fresh folder, in the same `$ <command>` syntax as the saved examples. */
function log(...commands) {
  const file = join(tmp("onrails-lean-section-brief-"), "session.txt");
  writeFileSync(file, `Synthetic alternative, not a measured session.\n${commands.map((c) => `$ ${c}`).join("\n")}\n`);
  return file;
}
const sumOthers = (r) => Object.entries(r.guides).filter(([g]) => g !== GUIDE).reduce((t, [, v]) => t + v.reads + v.unresolved, 0);

test("the saved sessions open exactly the files the slice names, in order, in separate calls", () => {
  const calls = (file) => readFileSync(file, "utf8").split("\n").filter((l) => l.startsWith("$ "));
  assert.deepEqual(calls(INDEX_LOG), ["$ cat .agents/docs/README.md"]);
  assert.deepEqual(calls(TASK_LOG), [
    "$ cat .agents/docs/README.md",
    `$ cat .agents/docs/${GUIDE}/README.md`,
    `$ cat .agents/docs/${BRIEF}`,
    `$ cat .agents/docs/${BRIEF}`,
  ]);
});

test("AC-12-3: both template reads count, priced at the guide's own bytes, with the index kept apart", () => {
  const index = cost(INDEX_LOG);
  assert.equal(index.calls, 1);
  assert.deepEqual(index.totals, { reads: 0, bytes: 0, unresolved: 0 }, "an index read is never a guide read");
  assert.deepEqual(index.index, { reads: 1, bytes: INDEX_B });
  assert.equal(index.skillReads, 0);

  const task = cost(TASK_LOG);
  assert.equal(task.calls, 4);
  assert.deepEqual(task.guides[GUIDE], { reads: 3, bytes: README_B + 2 * BRIEF_B, unresolved: 0 });
  assert.deepEqual(task.totals, task.guides[GUIDE], "no other guide is priced");
  assert.equal(sumOthers(task), 0);
  assert.deepEqual(task.index, { reads: 1, bytes: INDEX_B });
  assert.equal(task.skillReads, 0);

  const both = cost(INDEX_LOG, TASK_LOG);
  assert.equal(both.files, 2);
  assert.deepEqual(both.totals, { reads: 3, bytes: README_B + 2 * BRIEF_B, unresolved: 0 });
  assert.deepEqual(both.index, { reads: 2, bytes: 2 * INDEX_B });

  const text = node(COST, ["--docs", DOCS, INDEX_LOG, TASK_LOG]);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, new RegExp(`^\\| ${GUIDE} \\| 3 \\| ${README_B + 2 * BRIEF_B} \\| 0 \\|$`, "m"));
  assert.match(text.stdout, new RegExp(`Docs index: 2 reads, ${2 * INDEX_B} bytes\\. Skill-file reads, outside the guide total: 0\\.`));
});

test("AC-12-3: of the two sessions only the task session reaches the guide, with all three guide reads", () => {
  assert.deepEqual(reach(INDEX_LOG, TASK_LOG), {
    sessions: 2,
    pairs: [{ skill: GUIDE, guide: GUIDE, reached: 1, reads: 3, indexOnly: 0 }],
  });
  assert.deepEqual(reach(INDEX_LOG).pairs[0], { skill: GUIDE, guide: GUIDE, reached: 0, reads: 0, indexOnly: 0 });
});

test("AC-12-3 nearby alternatives: a lost repeat, a merged call, the wrong template or the wrong guide all differ", () => {
  const task = cost(TASK_LOG).guides[GUIDE];

  // One brief read instead of two: the repeat is lost and the cost drops by exactly one brief.
  const once = cost(log("cat .agents/docs/README.md", `cat .agents/docs/${GUIDE}/README.md`, `cat .agents/docs/${BRIEF}`));
  assert.deepEqual(once.guides[GUIDE], { reads: 2, bytes: README_B + BRIEF_B, unresolved: 0 });
  assert.equal(task.bytes - once.guides[GUIDE].bytes, BRIEF_B);

  // Both reads in one call count once: the saved session keeps them in separate calls on purpose.
  const merged = cost(log(`cat .agents/docs/${GUIDE}/README.md`, `cat .agents/docs/${BRIEF}; cat .agents/docs/${BRIEF}`));
  assert.equal(merged.guides[GUIDE].reads, 2);
  assert.notDeepEqual(merged.guides[GUIDE], task);

  // The sibling figure brief in place of the section brief prices a different file.
  const FIG_B = bytes(`${GUIDE}/templates/figure-brief.md`);
  assert.notEqual(FIG_B, BRIEF_B, "the alternative must be distinguishable by size");
  const figure = cost(log(`cat .agents/docs/${GUIDE}/README.md`, ...Array(2).fill(`cat .agents/docs/${GUIDE}/templates/figure-brief.md`)));
  assert.deepEqual(figure.guides[GUIDE], { reads: 3, bytes: README_B + 2 * FIG_B, unresolved: 0 });
  assert.notEqual(figure.guides[GUIDE].bytes, task.bytes);

  // Another guide's README and the index never reach writing-for-people.
  const wrong = log("cat .agents/docs/README.md", "cat .agents/docs/pyramid/README.md");
  const wrongCost = cost(wrong);
  assert.deepEqual(wrongCost.guides[GUIDE], { reads: 0, bytes: 0, unresolved: 0 });
  assert.deepEqual(wrongCost.guides.pyramid, { reads: 1, bytes: bytes("pyramid/README.md"), unresolved: 0 });
  assert.deepEqual(reach(wrong, TASK_LOG).pairs[0], { skill: GUIDE, guide: GUIDE, reached: 1, reads: 3, indexOnly: 0 });

  // A misspelled template path is unresolved, never priced as the brief.
  const typo = cost(log(`cat .agents/docs/${GUIDE}/templates/section-briefs.md`));
  assert.deepEqual(typo.guides[GUIDE], { reads: 0, bytes: 0, unresolved: 1 });
});
