// #3274 slice 3: two saved routing routes, assigning a build's first attempt and handling a verified failure on it,
// replayed with the existing reader scripts/lean/reference-cost.mjs (unchanged) against each mirrored skill tree.
// Synthetic loop logs only: no scenario run, no model call, nothing is dispatched or escalated.
//
// Both routes start at the same entry and run the same way until the "Escalation" section of routing/SKILL.md:
//   "Start on the role's default. Escalate only after a verified failure: a failed check or a rejected review, not a hunch."
//   "Deciding whether to escalate? Load `references/escalation.md` first."
// Route 1, scripts/lean/examples/routing-escalation/first.txt: the coordinator routes attempt 1 of a build.
//   routing/SKILL.md                  the entry. No attempt has run, so there is no verified failure: start on the
//                                     role's default and don't escalate. roles.mjs gives the model (a script run, not a read).
//   Why escalation.md is left out:    its references row says "You decide whether to escalate a job after a verified
//                                     failure", and nothing has failed yet.
// Route 2, second.txt: the same build's check failed, and the coordinator routes attempt 2.
//   routing/SKILL.md                  the same entry. A failed check is a verified failure, so the decision is reached.
//   routing/references/escalation.md  "Load `references/escalation.md` first": one step per verified failure.
// Difference: the entry is shared; route 2 adds exactly escalation.md, so its total exceeds route 1 by that file's size.
// Each route ends once the next attempt's route is known. Dispatching it is left out of both.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/routing-escalation");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "routing/SKILL.md";
const ESCALATION = "routing/references/escalation.md";
const ROUTES = {
  "first.txt": { routing: { entry: 1, references: [] } },
  "second.txt": { routing: { entry: 1, references: ["escalation.md"] } },
};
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

test("AC-routing-3: the route choices match the current routing skill's escalation rule", () => {
  for (const tree of TREES) {
    const skill = readFileSync(join(REPO, tree, ENTRY), "utf8");
    assert.match(skill, /\*\*Start on the role's default\.\*\* Escalate only after a verified failure: a failed check or a rejected review, not a hunch\./, `${tree}: route 1 starts on the default`);
    assert.match(skill, /\*\*Deciding whether to escalate\?\*\* Load `references\/escalation\.md` first/, `${tree}: route 2 loads escalation.md`);
    assert.match(skill, /\| `references\/escalation\.md` \| You decide whether to escalate a job after a verified failure\. \|/, `${tree}: the references row limits escalation.md to a verified failure`);
    const escalation = readFileSync(join(REPO, tree, ESCALATION), "utf8");
    assert.match(escalation, /One step per verified failure, two steps at most\./, `${tree}: escalation.md holds the step rule`);
  }
});

for (const [file, route] of Object.entries(ROUTES)) {
  for (const tree of TREES) {
    test(`AC-routing-3: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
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

test("AC-routing-3: route 1 is the routing entry alone; route 2 adds exactly escalation.md", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((f) => replay(tree, join(EXAMPLES, f)));
    const total = (r) => r.totals.entryBytes + r.totals.referenceBytes;
    assert.equal(total(first), bytes(tree, ENTRY), `${tree}: route 1 total is the entry's size`);
    assert.equal(total(second), bytes(tree, ENTRY) + bytes(tree, ESCALATION), `${tree}: route 2 total is entry plus escalation.md`);
    assert.equal(total(second) - total(first), bytes(tree, ESCALATION), `${tree}: signed difference is escalation.md's size`);
    assert.deepEqual([first.totals.entryReads, second.totals.entryReads], [1, 1]);
    assert.deepEqual([first.totals.referenceReads, second.totals.referenceReads], [0, 1]);
  }
});

test("AC-routing-3 catches: a route without the escalation read, or with it charged as an entry, no longer matches", () => {
  const tree = TREES[0];
  const replayText = (text) => {
    const dir = tmp("onrails-lean-routing-escalation-");
    put(dir, "route.txt", text);
    return replay(tree, join(dir, "route.txt"));
  };
  const original = readFileSync(join(EXAMPLES, "second.txt"), "utf8");
  const want = expected(tree, "routing", ROUTES["second.txt"].routing);
  const variants = {
    omitted: original.replace(/^\$ cat .*escalation\.md\n/m, ""),
    asEntry: original.replace(/^\$ cat .*escalation\.md$/m, "$ cat .agents/skills/routing/SKILL.md"),
  };
  assert.notEqual(variants.omitted, original);
  assert.notEqual(variants.asEntry, original);
  const omitted = replayText(variants.omitted).skills.routing;
  assert.notDeepEqual(omitted, want, "a route that skips escalation.md must not pass as route 2");
  assert.equal(omitted.referenceReads, 0);
  const asEntry = replayText(variants.asEntry);
  assert.notDeepEqual(asEntry.skills.routing, want, "escalation.md priced as another entry must not pass as route 2");
  assert.deepEqual([asEntry.skills.routing.entryReads, asEntry.totals.referenceBytes], [2, 0]);
});
