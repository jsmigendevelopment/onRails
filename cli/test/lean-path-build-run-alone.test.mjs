// #3105 slice 3: replays two saved build routes that both reach references/run-alone.md through
// scripts/lean/reference-cost.mjs (unchanged), once per skill tree. Synthetic logs only: no scenario run, no model call.
//
// Route 1, scripts/lean/examples/build-run-alone/first.txt: a ready issue, a builder run alone.
//   build/SKILL.md                    the skill entry
//   build/references/run-alone.md     step 3, "Run alone": the claim line
// Route 2, second.txt: the issue's scope is unclear before claiming, a builder run alone.
//   build/SKILL.md                    the skill entry
//   ask/SKILL.md                      step 2, "Use the `ask` skill": the questions, then stop
//   build/references/run-alone.md     step 2, "Run alone? Start the next ready issue": its "Unclear issue" section
// Shared cost: build/SKILL.md and build/references/run-alone.md, read once on each route. Route 2 adds the ask entry.
// Each route stops at the run-alone decision: the claim (route 1), or before any branch (route 2). Opening
// `coordinate` for the next issue is a new task and is left out of both.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/build-run-alone");
const TREES = [".agents/skills", ".claude/skills"];
const ROUTES = {
  "first.txt": { build: { entry: 1, references: ["run-alone.md"] } },
  "second.txt": { build: { entry: 1, references: ["run-alone.md"] }, ask: { entry: 1, references: [] } },
};
const SHARED = ["build/SKILL.md", "build/references/run-alone.md"];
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

test("AC-12-3: the route choices match the current build skill and run-alone reference", () => {
  for (const tree of TREES) {
    const skill = readFileSync(join(REPO, tree, "build/SKILL.md"), "utf8");
    const ref = readFileSync(join(REPO, tree, "build/references/run-alone.md"), "utf8");
    const step = (n) => skill.split("\n").find((l) => l.startsWith(`${n}. `)) ?? "";
    assert.match(skill, /\*\*Run alone\*\* \(no coordinator or live thread above you\)\? Read \[`references\/run-alone\.md`\]/, `${tree}: step 3 picks run-alone.md`);
    assert.match(step(2), /Use the `ask` skill/, `${tree}: step 2 opens ask`);
    assert.match(step(2), /Run alone\? Start the next ready issue \(step 14, "Run alone"\)/, `${tree}: step 2 sends a solo run to run-alone`);
    assert.match(skill, /\| `references\/run-alone\.md` \| Steps 2, 3 and 14, and you run alone\./, `${tree}: the references row covers steps 2 and 3`);
    assert.match(ref, /^## The claim \(step 3\)$/m, `${tree}: run-alone.md holds the claim`);
    assert.match(ref, /^## Unclear issue \(step 2\)$/m, `${tree}: run-alone.md holds the unclear-issue route`);
  }
});

for (const [file, route] of Object.entries(ROUTES)) {
  for (const tree of TREES) {
    test(`AC-12-3: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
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

test("AC-12-3: both routes carry the shared build entry and run-alone reference; only route 2 adds the ask entry", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((f) => replay(tree, join(EXAMPLES, f)));
    const shared = SHARED.reduce((t, rel) => t + bytes(tree, rel), 0);
    assert.equal(first.skills.build.entryBytes + first.skills.build.referenceBytes, shared);
    assert.equal(second.skills.build.entryBytes + second.skills.build.referenceBytes, shared);
    assert.equal(first.skills.ask.entryReads, 0);
    assert.equal(second.totals.entryBytes + second.totals.referenceBytes - shared, bytes(tree, "ask/SKILL.md"));
  }
});

test("AC-12-3 catches: a route without the run-alone read, or with it charged as an entry, no longer matches", () => {
  const tree = TREES[0];
  const replayText = (text) => {
    const dir = tmp("onrails-lean-run-alone-");
    put(dir, "route.txt", text);
    return replay(tree, join(dir, "route.txt"));
  };
  const original = readFileSync(join(EXAMPLES, "first.txt"), "utf8");
  const want = expected(tree, "build", ROUTES["first.txt"].build);
  const variants = {
    omitted: original.replace(/^\$ cat .*run-alone\.md\n/m, ""),
    asEntry: original.replace(/^\$ cat .*run-alone\.md$/m, "$ cat .agents/skills/build/SKILL.md"),
  };
  assert.notEqual(variants.omitted, original);
  assert.notEqual(variants.asEntry, original);
  const omitted = replayText(variants.omitted).skills.build;
  assert.notDeepEqual(omitted, want, "a route that skips run-alone.md must not pass as route 1");
  assert.equal(omitted.referenceReads, 0);
  const asEntry = replayText(variants.asEntry);
  assert.notDeepEqual(asEntry.skills.build, want, "run-alone.md priced as another entry must not pass as route 1");
  assert.deepEqual([asEntry.skills.build.entryReads, asEntry.totals.referenceBytes], [2, 0]);
});
