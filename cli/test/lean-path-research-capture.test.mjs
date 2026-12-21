// #3203 slice 4 (route 1 first traced for #3199 slice 5): replays two saved research routes that end where a new
// finding reaches its destination, through scripts/lean/reference-cost.mjs (unchanged), once per skill tree.
// Synthetic logs only: no example task is run, no model call.
//
// Both routes: below Full, a research worker resuming after step 2 with the draft written, its provenance recorded,
// the fact-check done and the index row added, so dossier.md's intro sends it straight to "Check and land it".
// Route 1, scripts/lean/examples/research-capture/first.txt: a new repo finding below Full (step 0 returns repo).
//   research/SKILL.md                  the skill entry
//   research/references/dossier.md     step 2: "Load references/dossier.md before step 3"; step 7's check passes
//   research/references/capture.md     step 9: a new dossier in repo mode below Full, "follow references/capture.md"
//   research/references/library.md     capture.md: "Find the library as library.md says"; a library is set, so
//                                      "Capture" in the same file. The library's own manifest and schema are not kit files.
// Route 2, second.txt: a direct library contribution (step 0 verifies a private library).
//   research/SKILL.md                  the skill entry
//   research/references/library.md     step 2: in private mode, follow "Write directly to the library" in library.md
//                                      before the brief; it finishes with "Capture" steps 6-8 in the same file
//   research/references/dossier.md     step 2: "Load references/dossier.md before step 3"
//   (step 9 skipped: "In private mode the dossier is already in the library (step 2)", and step 2 goes straight to
//   step 10 after the library pull request, so capture.md stays closed)
// Shared cost: SKILL.md, dossier.md and library.md, read once on each route. Only route 1 adds capture.md. Both routes
// stop once the library pull request is open, before step 10's recommendation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/research-capture");
const TREES = [".agents/skills", ".claude/skills"];
const ROUTES = {
  "first.txt": { research: { entry: 1, references: ["dossier.md", "capture.md", "library.md"] } },
  "second.txt": { research: { entry: 1, references: ["library.md", "dossier.md"] } },
};
const SHARED = ["research/SKILL.md", "research/references/dossier.md", "research/references/library.md"];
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

test("AC-12-4: the route choices match the current research skill and its references", () => {
  for (const tree of TREES) {
    const read = (rel) => readFileSync(join(REPO, tree, "research", rel), "utf8");
    const skill = read("SKILL.md");
    const step = (n) => skill.split("\n").find((l) => l.startsWith(`${n}. `)) ?? "";
    assert.match(skill, /Load `references\/dossier\.md` before step 3/, `${tree}: step 2 loads dossier.md for a new dossier`);
    assert.match(step(2), /In `private` mode, follow "Write directly to the library" in `references\/library\.md` before committing the brief/, `${tree}: step 2 sends private research to library.md`);
    assert.match(skill, /Go straight to step 10 after the library pull request\./, `${tree}: private research skips step 9`);
    assert.match(step(9), /^9\. \*\*Capture a new dossier to the library\*\* in `repo` mode below Full: follow \[?`references\/capture\.md`/, `${tree}: step 9 picks capture.md`);
    assert.match(step(9), /In `private` mode the dossier is already in the library \(step 2\)\./, `${tree}: step 9 skips capture in private mode`);
    assert.match(skill, /\| `references\/capture\.md` \| Step 9: a new dossier in `repo` mode below Full\. \|/, `${tree}: the capture row agrees`);
    assert.match(skill, /\| `references\/library\.md` \| Writing directly to the private library, or `capture\.md` sends you there\. \|/, `${tree}: the library row covers both routes`);

    const dossier = read("references/dossier.md");
    assert.match(dossier, /Draft written and its provenance recorded\? Read only this intro and "Check and land it"\./, `${tree}: a finished draft resumes at "Check and land it"`);
    assert.match(dossier, /Then go back to `SKILL\.md` step 9\./, `${tree}: dossier.md returns to step 9`);

    const capture = read("references/capture.md");
    assert.match(capture, /Load this for a new dossier in `repo` mode below Full, once it passes step 7's check\./, `${tree}: capture.md is for repo mode`);
    assert.match(capture, /Find the library as `library\.md` says/, `${tree}: capture.md sends you to library.md`);

    const library = read("references/library.md");
    assert.match(library, /^## Write directly to the library$/m, `${tree}: library.md holds the direct write`);
    assert.match(library, /Finish with Capture steps 6–8\./, `${tree}: the direct write finishes in the same file`);
    assert.match(library, /`library` set\? Go to "Capture"\./, `${tree}: a set library goes to "Capture"`);
    assert.match(library, /^## Capture$/m, `${tree}: "Capture" is in library.md`);
  }
});

for (const [file, route] of Object.entries(ROUTES)) {
  for (const tree of TREES) {
    test(`AC-12-4: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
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

test("AC-12-4: both routes carry the shared entry, dossier.md and library.md; only the repo route adds capture.md", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((f) => replay(tree, join(EXAMPLES, f)));
    const shared = SHARED.reduce((t, rel) => t + bytes(tree, rel), 0);
    const total = (r) => r.totals.entryBytes + r.totals.referenceBytes;
    assert.equal(total(first) - shared, bytes(tree, "research/references/capture.md"));
    assert.equal(total(second), shared);
    assert.deepEqual([first.skills.research.referenceReads, second.skills.research.referenceReads], [3, 2]);
  }
});

test("AC-12-4 catches: a repo route without the capture.md read, or with it charged as an entry, no longer matches", () => {
  const tree = TREES[0];
  const replayText = (text) => {
    const dir = tmp("onrails-lean-capture-");
    put(dir, "route.txt", text);
    return replay(tree, join(dir, "route.txt"));
  };
  const original = readFileSync(join(EXAMPLES, "first.txt"), "utf8");
  const want = expected(tree, "research", ROUTES["first.txt"].research);
  const variants = {
    omitted: original.replace(/^\$ cat .*capture\.md\n/m, ""),
    asEntry: original.replace(/^\$ cat .*capture\.md$/m, "$ cat .agents/skills/research/SKILL.md"),
  };
  assert.notEqual(variants.omitted, original);
  assert.notEqual(variants.asEntry, original);
  const omitted = replayText(variants.omitted).skills.research;
  assert.notDeepEqual(omitted, want, "a repo route that skips capture.md must not pass as route 1");
  assert.equal(omitted.referenceReads, 2);
  const asEntry = replayText(variants.asEntry);
  assert.notDeepEqual(asEntry.skills.research, want, "capture.md priced as another entry must not pass as route 1");
  const rest = ["dossier.md", "library.md"].reduce((t, r) => t + bytes(tree, `research/references/${r}`), 0);
  assert.deepEqual([asEntry.skills.research.entryReads, asEntry.totals.referenceBytes], [2, rest]);
});
