// #1890: `harvest` writes records where CLAUDE_PROJECT_DIR (or the current folder) points, while `carry` proves the
// merge in the checkout its script sits in (#490). When the two are different checkouts, carry also reads the records
// harvest wrote and writes its own beside them; the merge proof and main's .gitattributes stay its own checkout's.
// The git set-up is insights-carry-fakes.mjs: fx.dir is main's checkout with the scripts, fx.seed the other checkout.
import { test } from "node:test";
import assert from "node:assert/strict";
import { unixOnly } from "./helpers.mjs";
import { toLine } from "../src/insights-record.mjs";
import { CLASH, at, mergeMain, reviewed } from "./insights-carry-fakes.mjs";
import { JOB, ME, ME_ID, REVIEW, json, pathOf, put, record, records, run } from "./insights-land-fakes.mjs";

const COMMENTS = "repos/acme/app/issues/40/comments";
const BRANCH_UNION = { ...CLASH, feature: { "README.md": "feature\n", ".gitattributes": "*.md merge=union\n" } };

/**
 * The reviewer's verdict comment for `from`, harvested by main's scripts with CLAUDE_PROJECT_DIR at the other checkout.
 * `mainHolds`: main's checkout already holds the same two records, as `land` puts them on main.
 */
function harvestInto(fx, { mainHolds = false } = {}) {
  const body = `Code review: approve @ ${fx.from}\n\n${toLine({ ...JOB, sha: fx.from })}\n${toLine({ ...REVIEW, sha: fx.from })}`;
  const api = { [COMMENTS]: [{ id: 1, user: { login: ME, id: ME_ID }, body }] };
  const r = run(fx.dir, ["harvest", "--pr", "40", "--repo", "acme/app"], api, { env: { CLAUDE_PROJECT_DIR: fx.seed } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(at(fx.seed, fx.from).map((m) => m.kind).sort(), ["job", "review"], "harvest wrote in the CLAUDE_PROJECT_DIR checkout");
  assert.equal(at(fx.dir, fx.from).length, mainHolds ? 2 : 0, "and nothing new in main's checkout");
}

const carryWith = (fx, to) => run(fx.dir, ["carry", "--pr", "40", "--from", fx.from, "--to", to], {}, { env: { CLAUDE_PROJECT_DIR: fx.seed } });

test("AC-1890-1: WHEN harvest --pr runs with CLAUDE_PROJECT_DIR set to checkout A, and carry then runs from main's scripts in checkout B with the same CLAUDE_PROJECT_DIR THEN carry finds the harvested job and review records and exits 0 on a clean merge of main", unixOnly, () => {
  const fx = reviewed({ held: [] });
  const to = mergeMain(fx);
  harvestInto(fx);
  const r = carryWith(fx, to);
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /#40: carried the review of/);
  assert.deepEqual(at(fx.seed, to).map((m) => m.kind).sort(), ["job", "review"], "the merge commit's records are where harvest writes");
  assert.deepEqual(at(fx.dir, to), [], "nothing is written in main's checkout");
  const again = carryWith(fx, to);
  assert.equal(again.status, 0, again.stderr);
  assert.equal(at(fx.seed, to).length, 2, "a rerun writes nothing new");
});

test("AC-1890-1: WHEN both checkouts hold the reviewed sha's job and review records THEN carry exits 0 and writes the merge commit's records where has-records with the same CLAUDE_PROJECT_DIR finds them", unixOnly, () => {
  const fx = reviewed();
  const to = mergeMain(fx);
  harvestInto(fx, { mainHolds: true });
  const r = carryWith(fx, to);
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.deepEqual(at(fx.seed, to).map((m) => m.kind).sort(), ["job", "review"], "the merge commit's records are where harvest writes");
  // The gate re-runs on the merge commit and writes its own check record where harvest writes; carry never makes one.
  const check = record("check", { sha: to, job: null, tool: null, commands: [{ name: "pnpm check", result: "pass", seconds: 9 }], failed_step: null, flaky_rerun: false });
  put(fx.seed, pathOf(check, "c00001"), json(check));
  const has = run(fx.dir, ["has-records", "--pr", "40", "--sha", to], {}, { env: { CLAUDE_PROJECT_DIR: fx.seed } });
  assert.equal(has.status, 0, `${has.stdout}${has.stderr}`);
});

test("AC-1890-2: WHEN the reviewed sha has no records in either folder THEN carry still exits 1 with its current message", unixOnly, () => {
  const fx = reviewed({ held: [] });
  const to = mergeMain(fx);
  const before = [records(fx.dir), records(fx.seed)].map((r) => Object.keys(r).length);
  const r = carryWith(fx, to);
  assert.equal(r.status, 1, `${r.stdout}${r.stderr}`);
  assert.equal(r.stderr, `insights: not carried: #40 has no job and review records at the reviewed ${fx.from} here: harvest first. Send the merge commit to a fresh pr-review.\n`);
  assert.deepEqual([records(fx.dir), records(fx.seed)].map((r) => Object.keys(r).length), before, "writes nothing in either");
});

test("AC-1890-3: WHEN the branch's own .gitattributes differs from main's THEN carry still decides the clean merge from main's checkout, with the records in the branch's checkout", unixOnly, () => {
  const fx = reviewed({ ...BRANCH_UNION, held: [] });
  const to = mergeMain(fx);
  harvestInto(fx);
  const r = carryWith(fx, to);
  assert.equal(r.status, 1, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /conflicts/, r.stderr);
  assert.deepEqual([at(fx.dir, to), at(fx.seed, to)], [[], []], "writes nothing in either");
});
