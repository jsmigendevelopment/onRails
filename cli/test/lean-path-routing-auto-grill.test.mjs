// #3274 slice 2: replays two saved routing routes that start at the same entry and differ only in the job being routed,
// through scripts/lean/reference-cost.mjs (unchanged), once per skill tree. Synthetic logs only: no scenario run, no
// model call, no dispatch.
//
// Both routes: the coordinator opens routing/SKILL.md to choose a model and effort. They differ at the Jobs table row.
//
// Route 1, scripts/lean/examples/routing-auto-grill/first.txt: a routine builder (normal lane, Complexity 3).
//   routing/SKILL.md                    the skill entry; the "Building an issue" row and the builder role answer it, and
//                                       `roles.mjs --job build` (a script, not a skill file) reads the profile. Fast tier,
//                                       so no strongest-tier question; auto-grill.md says "A builder assignment never needs it".
// Route 2, second.txt: the auto grill run, the self-grill and the interview review that checks it.
//   routing/SKILL.md                    the same entry; the "Auto grill" row says "Choosing its model? Load
//                                       `references/auto-grill.md`", and the References table agrees
//   routing/references/auto-grill.md    the recommendation table. The strongest-tier answer is asked once per session and is
//                                       already recorded in this route, so no other reference is opened.
// Shared cost: routing/SKILL.md, one entry read on both routes. The routes differ by exactly routing's auto-grill.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/routing-auto-grill");
const TREES = [".agents/skills", ".claude/skills"];
const CONDITIONAL = "routing/references/auto-grill.md";
const ROUTES = {
  "first.txt": { routing: { entry: 1, references: [] } },
  "second.txt": { routing: { entry: 1, references: ["auto-grill.md"] } },
};
const SHARED = ["routing/SKILL.md"];
const ZERO = { entryReads: 0, entryBytes: 0, referenceReads: 0, referenceBytes: 0, unresolved: 0, loadWeighted: 0 };

/** UTF-8 byte size, measured from the file's text, independently of reference-cost.mjs's inventory. */
const bytes = (tree, rel) => Buffer.byteLength(readFileSync(join(REPO, tree, rel), "utf8"), "utf8");
const sum = (tree, rels) => rels.reduce((t, rel) => t + bytes(tree, rel), 0);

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

test("AC-routing-2: the route choices match the current routing skill and its auto grill reference", () => {
  for (const tree of TREES) {
    const skill = readFileSync(join(REPO, tree, "routing/SKILL.md"), "utf8");
    const auto = readFileSync(join(REPO, tree, CONDITIONAL), "utf8");
    const row = (name) => skill.split("\n").find((l) => l.startsWith(`| ${name}`)) ?? "";
    assert.match(row("Building an issue"), /Fast · \*\*medium\*\*\. The \*\*builder\*\* role\./, `${tree}: a routine build is the builder role`);
    assert.doesNotMatch(row("Building an issue"), /references\//, `${tree}: the build row names no reference`);
    assert.match(row("**Auto grill:**"), /the self-grill and its review/, `${tree}: the auto grill row covers the review`);
    assert.match(row("**Auto grill:**"), /Choosing its model\? Load `references\/auto-grill\.md`\./, `${tree}: the auto grill row loads auto-grill.md`);
    assert.match(skill, /\| `references\/auto-grill\.md` \| Choosing the model and effort for an auto grill run\. \|/, `${tree}: the references row agrees`);
    assert.match(skill, /`roles\.mjs --job <build\|/, `${tree}: the build route is read by script`);
    assert.match(auto, /^Load this to choose an auto grill run's model and effort/m, `${tree}: auto-grill.md is for this choice`);
    assert.match(auto, /A builder assignment never needs it\./, `${tree}: auto-grill.md excludes builder assignments`);
    assert.match(auto, /asked once per session/, `${tree}: a recorded strongest-tier answer is not asked again`);
  }
});

for (const [file, route] of Object.entries(ROUTES)) {
  for (const tree of TREES) {
    test(`AC-routing-2: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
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

test("AC-routing-2: both routes carry the shared entry; only the auto grill route adds auto-grill.md, by its exact size", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((f) => replay(tree, join(EXAMPLES, f)));
    const total = (r) => r.totals.entryBytes + r.totals.referenceBytes;
    assert.equal(total(first), sum(tree, SHARED), `${tree}: route 1 is the entry alone`);
    assert.equal(total(second), sum(tree, [...SHARED, CONDITIONAL]), `${tree}: route 2 is the entry plus auto-grill.md`);
    assert.equal(total(second) - total(first), bytes(tree, CONDITIONAL), `${tree}: the signed difference is auto-grill.md`);
    assert.ok(bytes(tree, CONDITIONAL) > 0);
    assert.deepEqual([first.totals.entryReads, second.totals.entryReads], [1, 1]);
    assert.deepEqual([first.totals.referenceReads, second.totals.referenceReads], [0, 1]);
  }
  const logs = ["first.txt", "second.txt"].map((f) => readFileSync(join(EXAMPLES, f), "utf8"));
  assert.doesNotMatch(logs[0], /^\$ cat .*auto-grill\.md$/m, "route 1 omits auto-grill.md");
  assert.match(logs[1], /^\$ cat \.agents\/skills\/routing\/references\/auto-grill\.md$/m, "route 2 opens auto-grill.md");
  const order = (log) => log.split("\n").filter((l) => /^\$ cat /.test(l));
  assert.deepEqual(order(logs[1]), ["$ cat .agents/skills/routing/SKILL.md", "$ cat .agents/skills/routing/references/auto-grill.md"], "route 2 reads the entry, then the reference");
});

test("AC-routing-2 catches: an auto grill route without the conditional read, or with only the entry priced, no longer matches", () => {
  const tree = TREES[0];
  const replayText = (text) => {
    const dir = tmp("onrails-lean-routing-auto-grill-");
    put(dir, "route.txt", text);
    return replay(tree, join(dir, "route.txt"));
  };
  const original = readFileSync(join(EXAMPLES, "second.txt"), "utf8");
  const want = expected(tree, "routing", ROUTES["second.txt"].routing);
  const variants = {
    omitted: original.replace(/^\$ cat .*auto-grill\.md\n/m, ""),
    asEntry: original.replace(/^\$ cat .*auto-grill\.md$/m, "$ cat .agents/skills/routing/SKILL.md"),
  };
  assert.notEqual(variants.omitted, original);
  assert.notEqual(variants.asEntry, original);
  const omitted = replayText(variants.omitted).skills.routing;
  assert.notDeepEqual(omitted, want, "a route that skips auto-grill.md must not pass as route 2");
  assert.equal(omitted.referenceReads, 0);
  const asEntry = replayText(variants.asEntry).skills.routing;
  assert.notDeepEqual(asEntry, want, "counting only the entry file must not pass as route 2");
  assert.deepEqual([asEntry.entryReads, asEntry.referenceBytes], [2, 0]);
});
