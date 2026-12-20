// #3272 slice 3: replays two saved issues-skill routes through scripts/lean/reference-cost.mjs (unchanged), once per
// skill tree. Synthetic logs only: no scenario run, no model call, no issue written or checked.
//
// Route 1, scripts/lean/examples/issues-consistency/first.txt: the CTO drafts the issue for one step of the plan.
//   issues/SKILL.md                      the skill entry; the drafter starts at step 1 and writes the step's issue
// Route 2, second.txt: a fresh agent independently checks the pass's issues against the plan.
//   issues/SKILL.md                      the skill entry; step 13 briefs this agent as the fresh checker
//   issues/references/consistency.md     the references row, "Step 13: you are the fresh checker"
// Why they differ: step 13 hands the consistency check to a fresh agent ("Start a fresh agent with 'Read
// consistency.md ...'"), so the drafter never opens consistency.md and only the checker pays for it. Shared cost: the
// entry, read once on each route. Both routes stop where they part, right after the entry (route 1) or once the
// checklist is open (route 2). The drafter's later reads (sizing.md at step 6, recipes.md at step 12) come after that
// point and are left out; the plan docs and issues the checker reads are project files, not skill files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/issues-consistency");
const TREES = [".agents/skills", ".claude/skills"];
const ROUTES = {
  "first.txt": { issues: { entry: 1, references: [] } },
  "second.txt": { issues: { entry: 1, references: ["consistency.md"] } },
};
const SHARED = ["issues/SKILL.md"];
const ZERO = { entryReads: 0, entryBytes: 0, referenceReads: 0, referenceBytes: 0, unresolved: 0, loadWeighted: 0 };

/** UTF-8 byte size, measured from the file's text, independently of reference-cost.mjs's inventory. */
const bytes = (tree, rel) => Buffer.byteLength(readFileSync(join(REPO, tree, rel), "utf8"), "utf8");

const replay = (tree, log) => {
  const out = spawnSync(process.execPath, [SCRIPT, "--json", "--skills", join(REPO, tree), log], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
};

/** The row reference-cost.mjs should report for one skill on one route, from the route table above. */
function expected(tree, skill, step) {
  const entryBytes = step.entry * bytes(tree, `${skill}/SKILL.md`);
  const referenceBytes = step.references.reduce((t, r) => t + bytes(tree, `${skill}/references/${r}`), 0);
  const reads = step.entry + step.references.length;
  return { entryReads: step.entry, entryBytes, referenceReads: step.references.length, referenceBytes, unresolved: 0, loadWeighted: reads * bytes(tree, `${skill}/SKILL.md`) };
}

test("AC-issues-3: the route choices match the current issues skill and its consistency reference", () => {
  for (const tree of TREES) {
    const skill = readFileSync(join(REPO, tree, "issues/SKILL.md"), "utf8");
    const consistency = readFileSync(join(REPO, tree, "issues/references/consistency.md"), "utf8");
    assert.match(skill, /1\. \*\*The current pass only\.\*\*/, `${tree}: the drafter starts at step 1`);
    assert.match(skill, /13\. \*\*Consistency check,\*\* after the issues for a pass or a re-plan are written\. Start a fresh agent with "Read `\.agents\/skills\/issues\/references\/consistency\.md` and check pass <N>\."/, `${tree}: step 13 hands the check to a fresh agent`);
    assert.match(skill, /\| `references\/consistency\.md` \| Step 13: you are the fresh checker\. \|/, `${tree}: the references row loads consistency.md for the checker only`);
    assert.match(consistency, /^# Consistency check: read-only, before anything is built$/m, `${tree}: consistency.md is the checker's checklist`);
    assert.match(consistency, /^## Read$/m, `${tree}: the checker's further reads are project docs, listed under Read`);
  }
});

for (const [file, route] of Object.entries(ROUTES)) {
  for (const tree of TREES) {
    test(`AC-issues-3: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
      const r = replay(tree, join(EXAMPLES, file));
      assert.equal(r.files, 1);
      for (const [skill, row] of Object.entries(r.skills)) {
        const want = route[skill] ? expected(tree, skill, route[skill]) : ZERO;
        assert.deepEqual(row, want, `${tree} ${file}: ${skill}`);
      }
      const rows = Object.keys(route).map((s) => expected(tree, s, route[s]));
      for (const key of ["entryReads", "entryBytes", "referenceReads", "referenceBytes"]) {
        assert.equal(r.totals[key], rows.reduce((t, row) => t + row[key], 0), `${tree} ${file}: total ${key}`);
      }
      assert.equal(r.totals.unresolved, 0);
    });
  }
}

test("AC-issues-3: both routes carry the shared issues entry; only the checker adds consistency.md", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((f) => replay(tree, join(EXAMPLES, f)));
    const shared = SHARED.reduce((t, rel) => t + bytes(tree, rel), 0);
    assert.equal(first.totals.entryBytes + first.totals.referenceBytes, shared, `${tree}: the drafter pays the entry only`);
    assert.equal(first.totals.referenceReads, 0, `${tree}: the drafter opens no reference before the routes part`);
    const extra = bytes(tree, "issues/references/consistency.md");
    assert.ok(extra > 0);
    const difference = second.totals.entryBytes + second.totals.referenceBytes - (first.totals.entryBytes + first.totals.referenceBytes);
    assert.equal(difference, extra, `${tree}: the signed difference is consistency.md's size`);
    assert.deepEqual([first.totals.entryReads, second.totals.entryReads], [1, 1]);
  }
});

test("AC-issues-3 catches: a checker route without the consistency read, or with it charged as an entry, no longer matches", () => {
  const tree = TREES[0];
  const replayText = (text) => {
    const dir = tmp("onrails-lean-issues-consistency-");
    put(dir, "route.txt", text);
    return replay(tree, join(dir, "route.txt"));
  };
  const original = readFileSync(join(EXAMPLES, "second.txt"), "utf8");
  const want = expected(tree, "issues", ROUTES["second.txt"].issues);
  const variants = {
    omitted: original.replace(/^\$ cat .*consistency\.md\n/m, ""),
    asEntry: original.replace(/^\$ cat .*consistency\.md$/m, "$ cat .agents/skills/issues/SKILL.md"),
  };
  assert.notEqual(variants.omitted, original);
  assert.notEqual(variants.asEntry, original);
  const omitted = replayText(variants.omitted).skills.issues;
  assert.notDeepEqual(omitted, want, "a route that skips consistency.md must not pass as route 2");
  assert.equal(omitted.referenceReads, 0);
  const asEntry = replayText(variants.asEntry);
  assert.notDeepEqual(asEntry.skills.issues, want, "consistency.md priced as another entry must not pass as route 2");
  assert.deepEqual([asEntry.skills.issues.entryReads, asEntry.totals.referenceBytes], [2, 0]);
});
