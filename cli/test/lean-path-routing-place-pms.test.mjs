// #3274 slice 4: two saved routing routes, placing one builder on one numbered build and placing a batch of two
// coordinators (PMs) at once, replayed with the existing reader scripts/lean/reference-cost.mjs (unchanged) against
// each mirrored skill tree. Synthetic loop logs and fictional PMs only: no roster is opened, no batch check is run,
// nothing is placed or dispatched.
//
// Both routes start at the same entry, in the same model selection context, and run the same way until the
// "Place PMs" section of routing/SKILL.md:
//   "Placing a batch of PMs? Load `references/place-pms.md` first: the private roster, the batch check and the placement order."
// Route 1, scripts/lean/examples/routing-place-pms/first.txt: the coordinator places the builder for one build.
//   routing/SKILL.md                  the entry. "Building an issue" gives the builder role at its default
//                                     (roles.mjs, a script run, not a read). One build is not a batch of PMs.
//   Why place-pms.md is left out:     its references row says "You place a batch of PMs. Never for one build or review."
// Route 2, second.txt: the coordinator places two PMs at once.
//   routing/SKILL.md                  the same entry. Two PMs together are a batch, so the "Place PMs" rule is reached.
//   routing/references/place-pms.md   "Load `references/place-pms.md` first": the batch check takes every contender at once.
// Difference: the entry is shared; route 2 adds exactly place-pms.md, so its total exceeds route 1 by that file's size.
// Each route ends once its next step is known. Opening the roster and running the batch check are left out of both.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { countCall, emptyCosts, kitFiles } from "../../scripts/lean/reference-cost.mjs";
import { callsInLine, skillNames } from "../../scripts/lean/usage.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/routing-place-pms");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "routing/SKILL.md";
const PLACE_PMS = "routing/references/place-pms.md";
const ROUTES = {
  "first.txt": { routing: { entry: 1, references: [] } },
  "second.txt": { routing: { entry: 1, references: ["place-pms.md"] } },
};
// The ordered relative paths each route selects, the same on every mirrored tree (AC-3274-1).
const PATHS = { "first.txt": [ENTRY], "second.txt": [ENTRY, PLACE_PMS] };
const ZERO = { entryReads: 0, entryBytes: 0, referenceReads: 0, referenceBytes: 0, unresolved: 0, loadWeighted: 0 };

/** UTF-8 byte size, measured from the file's text, independently of reference-cost.mjs's inventory. */
const bytes = (tree, rel) => Buffer.byteLength(readFileSync(join(REPO, tree, rel), "utf8"), "utf8");

const replay = (tree, log) => {
  const out = spawnSync(process.execPath, [SCRIPT, "--json", "--skills", join(REPO, tree), log], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
};

/**
 * The ordered kit paths the reader resolves for one log on one tree: the reader's own countCall over usage.mjs's
 * callsInLine, with an inventory that records each path it is asked to price. Paths the tree lacks are kept too.
 */
function selected(tree, text) {
  const dir = join(REPO, tree);
  const names = skillNames(dir);
  const inventory = kitFiles(dir, names);
  const asked = [];
  const files = { has: (k) => (asked.push(k), inventory.has(k)), get: (k) => inventory.get(k) };
  const costs = emptyCosts(names);
  for (const line of text.split(/\r?\n/)) for (const call of callsInLine(line)) countCall(costs, files, call);
  return asked;
}

/** The row reference-cost.mjs should report for one skill on one route, from the route table above. */
function expected(tree, skill, step) {
  const entryBytes = step.entry * bytes(tree, `${skill}/SKILL.md`);
  const referenceBytes = step.references.reduce((t, r) => t + bytes(tree, `${skill}/references/${r}`), 0);
  const reads = step.entry + step.references.length;
  return { entryReads: step.entry, entryBytes, referenceReads: step.references.length, referenceBytes, unresolved: 0, loadWeighted: reads * bytes(tree, `${skill}/SKILL.md`) };
}

test("AC-routing-4: the route choices match the current routing skill's place-PMs rule", () => {
  for (const tree of TREES) {
    const skill = readFileSync(join(REPO, tree, ENTRY), "utf8");
    assert.match(skill, /\| Building an issue \| Fast · \*\*medium\*\*\. The \*\*builder\*\* role\./, `${tree}: route 1 places the builder at its default`);
    assert.match(skill, /\*\*Placing a batch of PMs\?\*\* Load `references\/place-pms\.md` first/, `${tree}: route 2 loads place-pms.md`);
    assert.match(skill, /\| `references\/place-pms\.md` \| You place a batch of PMs\. Never for one build or review\. \|/, `${tree}: the references row keeps place-pms.md off one build`);
    const placePms = readFileSync(join(REPO, tree, PLACE_PMS), "utf8");
    assert.match(placePms, /First send all contenders together/, `${tree}: place-pms.md holds the batch check`);
  }
});

for (const [file, route] of Object.entries(ROUTES)) {
  for (const tree of TREES) {
    test(`AC-routing-4: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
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

test("AC-routing-4: route 1 is the routing entry alone; route 2 adds exactly place-pms.md", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((f) => replay(tree, join(EXAMPLES, f)));
    const total = (r) => r.totals.entryBytes + r.totals.referenceBytes;
    assert.equal(total(first), bytes(tree, ENTRY), `${tree}: route 1 total is the entry's size`);
    assert.equal(total(second), bytes(tree, ENTRY) + bytes(tree, PLACE_PMS), `${tree}: route 2 total is entry plus place-pms.md`);
    assert.equal(total(second) - total(first), bytes(tree, PLACE_PMS), `${tree}: signed difference is place-pms.md's size`);
    assert.deepEqual([first.totals.entryReads, second.totals.entryReads], [1, 1]);
    assert.deepEqual([first.totals.referenceReads, second.totals.referenceReads], [0, 1]);
  }
});

test("AC-3274-1: each route selects the same ordered relative paths on both mirrored trees", () => {
  for (const [file, want] of Object.entries(PATHS)) {
    const text = readFileSync(join(EXAMPLES, file), "utf8");
    const perTree = TREES.map((tree) => selected(tree, text));
    for (const [i, tree] of TREES.entries()) assert.deepEqual(perTree[i], want, `${tree} ${file}: selected paths`);
    assert.deepEqual(perTree[0], perTree[1], `${file}: both trees select the same ordered paths`);
  }
});

test("AC-3274-1 catches: a different reference with the same byte count changes the selected paths, not the totals", () => {
  const tree = TREES[0];
  const dir = tmp("onrails-lean-routing-place-pms-same-size-");
  // A mirror where escalation.md is padded to place-pms.md's exact size: the byte totals can no longer tell them apart.
  for (const rel of [ENTRY, PLACE_PMS]) put(dir, rel, readFileSync(join(REPO, tree, rel), "utf8"));
  put(dir, "routing/references/escalation.md", "x".repeat(bytes(tree, PLACE_PMS)));
  const original = readFileSync(join(EXAMPLES, "second.txt"), "utf8");
  const swapped = original.replace(/^(\$ cat .*\/references\/)place-pms\.md$/m, "$1escalation.md");
  assert.notEqual(swapped, original);
  put(dir, "swapped.txt", swapped);
  const out = spawnSync(process.execPath, [SCRIPT, "--json", "--skills", dir, join(dir, "swapped.txt")], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout);
  assert.equal(r.totals.entryBytes + r.totals.referenceBytes, bytes(tree, ENTRY) + bytes(tree, PLACE_PMS), "same totals as route 2");
  assert.notDeepEqual(selected(tree, swapped), PATHS["second.txt"], "a different reference must not pass as route 2's paths");
});

test("AC-routing-4 catches: a route without the place-pms read, or with it charged as an entry, no longer matches", () => {
  const tree = TREES[0];
  const replayText = (text) => {
    const dir = tmp("onrails-lean-routing-place-pms-");
    put(dir, "route.txt", text);
    return replay(tree, join(dir, "route.txt"));
  };
  const original = readFileSync(join(EXAMPLES, "second.txt"), "utf8");
  const want = expected(tree, "routing", ROUTES["second.txt"].routing);
  const variants = {
    omitted: original.replace(/^\$ cat .*place-pms\.md\n/m, ""),
    asEntry: original.replace(/^\$ cat .*place-pms\.md$/m, "$ cat .agents/skills/routing/SKILL.md"),
  };
  assert.notEqual(variants.omitted, original);
  assert.notEqual(variants.asEntry, original);
  const omitted = replayText(variants.omitted).skills.routing;
  assert.notDeepEqual(omitted, want, "a route that skips place-pms.md must not pass as route 2");
  assert.equal(omitted.referenceReads, 0);
  const asEntry = replayText(variants.asEntry);
  assert.notDeepEqual(asEntry.skills.routing, want, "place-pms.md priced as another entry must not pass as route 2");
  assert.deepEqual([asEntry.skills.routing.entryReads, asEntry.totals.referenceBytes], [2, 0]);
});
