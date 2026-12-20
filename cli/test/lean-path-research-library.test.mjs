// #3199 slice 1: replays two saved research routes that both reach references/library.md through
// scripts/lean/reference-cost.mjs (unchanged), once per skill tree. Synthetic logs only: no scenario run, no model call.
//
// Route 1, scripts/lean/examples/research-library/first.txt: the library location is configured (private mode).
//   research/SKILL.md                    the skill entry; step 0's destination returns a verified library_path
//   research/references/library.md      step 2, "follow 'Write directly to the library'": Capture step 2 uses library_path
// Route 2, second.txt: the location is not configured for the run (repo mode, below Full), so it is located first.
//   research/SKILL.md                    the skill entry; step 0's destination returns repo
//   research/references/dossier.md       step 2, "Load `references/dossier.md` before step 3": the new dossier
//   research/references/capture.md       step 9, "follow `references/capture.md`"
//   research/references/library.md      capture.md, "Find the library as `library.md` says"
// Shared cost: research/SKILL.md and research/references/library.md, read once on each route. Route 2 adds dossier.md
// and capture.md. Each route stops once the library's location is known: the checkout (route 1), or the printed
// `library` and `library_path` (route 2). The capture after that is left out of both.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/research-library");
const TREES = [".agents/skills", ".claude/skills"];
const ROUTES = {
  "first.txt": { research: { entry: 1, references: ["library.md"] } },
  "second.txt": { research: { entry: 1, references: ["dossier.md", "capture.md", "library.md"] } },
};
const SHARED = ["research/SKILL.md", "research/references/library.md"];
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

test("AC-12-1: the route choices match the current research skill, capture and library references", () => {
  for (const tree of TREES) {
    const skill = readFileSync(join(REPO, tree, "research/SKILL.md"), "utf8");
    const capture = readFileSync(join(REPO, tree, "research/references/capture.md"), "utf8");
    const library = readFileSync(join(REPO, tree, "research/references/library.md"), "utf8");
    assert.match(skill, /In `private` mode, follow "Write directly to the library" in `references\/library\.md`/, `${tree}: step 2 picks library.md when the library is configured`);
    assert.match(skill, /Load `references\/dossier\.md` before step 3/, `${tree}: step 2 requires dossier.md for a new dossier`);
    assert.match(skill, /\*\*Capture a new dossier to the library\*\* in `repo` mode below Full: follow `references\/capture\.md`/, `${tree}: step 9 picks capture.md`);
    assert.match(skill, /\| `references\/library\.md` \| Writing directly to the private library, or `capture\.md` sends you there\./, `${tree}: the references row covers both routes`);
    assert.match(capture, /Find the library as `library\.md` says \("Find the library"\)/, `${tree}: capture.md sends you to library.md`);
    assert.match(library, /^## Write directly to the library$/m, `${tree}: library.md holds the configured route`);
    assert.match(library, /Use `library` and `library_path` from that result/, `${tree}: route 1 takes the location from destination`);
    assert.match(library, /^## Find the library$/m, `${tree}: library.md holds the locate-first route`);
    assert.match(library, /research-library\.mjs library \.`\. .*prints `library` .* and `library_path`/, `${tree}: route 2 locates the library with the script`);
  }
});

for (const [file, route] of Object.entries(ROUTES)) {
  for (const tree of TREES) {
    test(`AC-12-1: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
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

test("AC-12-1: both routes carry the shared research entry and library reference; only route 2 adds dossier.md and capture.md", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((f) => replay(tree, join(EXAMPLES, f)));
    const shared = SHARED.reduce((t, rel) => t + bytes(tree, rel), 0);
    assert.equal(first.totals.entryBytes + first.totals.referenceBytes, shared);
    const extra = bytes(tree, "research/references/dossier.md") + bytes(tree, "research/references/capture.md");
    assert.equal(second.totals.entryBytes + second.totals.referenceBytes - shared, extra);
    assert.deepEqual([first.totals.entryReads, second.totals.entryReads], [1, 1]);
  }
});

test("AC-12-1 catches: a route without the library read, or with it charged as an entry, no longer matches", () => {
  const tree = TREES[0];
  const replayText = (text) => {
    const dir = tmp("onrails-lean-research-library-");
    put(dir, "route.txt", text);
    return replay(tree, join(dir, "route.txt"));
  };
  const original = readFileSync(join(EXAMPLES, "first.txt"), "utf8");
  const want = expected(tree, "research", ROUTES["first.txt"].research);
  const variants = {
    omitted: original.replace(/^\$ cat .*library\.md\n/m, ""),
    asEntry: original.replace(/^\$ cat .*library\.md$/m, "$ cat .agents/skills/research/SKILL.md"),
  };
  assert.notEqual(variants.omitted, original);
  assert.notEqual(variants.asEntry, original);
  const omitted = replayText(variants.omitted).skills.research;
  assert.notDeepEqual(omitted, want, "a route that skips library.md must not pass as route 1");
  assert.equal(omitted.referenceReads, 0);
  const asEntry = replayText(variants.asEntry);
  assert.notDeepEqual(asEntry.skills.research, want, "library.md priced as another entry must not pass as route 1");
  assert.deepEqual([asEntry.skills.research.entryReads, asEntry.totals.referenceBytes], [2, 0]);
});
