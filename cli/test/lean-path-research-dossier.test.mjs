// #3203 slice 1 (route first traced for #3199 slice 2): replays two saved research routes that separate a lookup that
// answers the question from a confirmed gap ready for a new dossier, through scripts/lean/reference-cost.mjs
// (unchanged), once per skill tree. Synthetic logs only: no scenario run, no model call.
//
// Both routes: repo mode, below Full, one question. The two prompts:
//   first.txt   "Did we already research which email provider to use? Reuse that answer if it is still current."
//   second.txt  "Step 1 found no current dossier on which email provider to use. Research that one question in a new
//               dossier."
// Route 1, scripts/lean/examples/research-dossier/first.txt: the lookup answers the question; a prior dossier is reused.
//   research/SKILL.md                  the skill entry; the background helper runs step 1. The repo index
//                                      (docs/research/README.md) is a project file. The lookup hits: "Reuse each
//                                      `current` dossier and finish that question here." No step 2 worker starts, step 9
//                                      skips a reused dossier, and step 10's decision record is a project file.
//   (references/dossier.md stays closed: the table loads it for "Steps 3 to 8: a new dossier", and its intro says
//   "A reused `current` dossier skips this file".)
// Route 2, second.txt: step 1 confirmed a gap, so the question is ready for a new dossier.
//   research/SKILL.md                  the skill entry; the worker's brief names one question and says step 1 ran and
//                                      found no `current` dossier, so it starts at step 2 ("Briefed as that thread? Step
//                                      2 is you.")
//   research/references/dossier.md     step 2, "Load `references/dossier.md` before step 3"
//   The route stops where step 3 starts writing: the template, store and provenance reads belong to the draft itself.
// Shared cost: research/SKILL.md, read once on each route. Route 2 adds dossier.md; route 1 adds nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/research-dossier");
const TREES = [".agents/skills", ".claude/skills"];
const ROUTES = {
  "first.txt": {
    prompt: "Did we already research which email provider to use? Reuse that answer if it is still current.",
    reads: { research: { entry: 1, references: [] } },
  },
  "second.txt": {
    prompt: "Step 1 found no current dossier on which email provider to use. Research that one question in a new dossier.",
    reads: { research: { entry: 1, references: ["dossier.md"] } },
  },
};
const SHARED = ["research/SKILL.md"];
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

/** The kit files a saved log reads, in order, as "<skill>/<file>". Prose lines name no kit path. */
const readsIn = (text) => text.split("\n").filter((l) => l.startsWith("$ ")).map((l) => {
  const m = /^\$ cat \.agents\/skills\/(.+)$/.exec(l);
  assert.ok(m, `every command is a plain read of a public kit file: ${l}`);
  return m[1];
});

test("AC-12-1: the route choices match the current research skill and dossier.md", () => {
  for (const tree of TREES) {
    const read = (rel) => readFileSync(join(REPO, tree, "research", rel), "utf8");
    const skill = read("SKILL.md");
    const step = (n) => skill.split("\n").find((l) => l.startsWith(`${n}. `)) ?? "";
    // Route 1: the lookup's hit is reused in step 1, and nothing in that path loads a reference.
    assert.match(skill, /Reuse each `current` dossier and finish that question here\./, `${tree}: a hit is reused in step 1`);
    assert.match(skill, /Only questions without a `current` dossier go to step 2\./, `${tree}: a reused question never reaches step 2`);
    assert.match(step(9), /Skip it for a quick lookup \(a version, a doc link\) and a reused dossier\./, `${tree}: step 9 skips a reused dossier`);
    const lookups = skill.slice(skill.indexOf("1. **Check what's known.**"), skill.indexOf("2. **Run it in its own thread**"));
    assert.doesNotMatch(lookups, /references\//, `${tree}: step 1 loads no reference`);
    assert.match(skill, /\| `references\/dossier\.md` \| Steps 3 to 8: a new dossier after step 2's receipt check\. \|/, `${tree}: the dossier row is for new dossiers only`);
    // Route 2: a brief that documents the gap starts at step 2, and step 2 loads dossier.md.
    assert.match(step(1), /Start at step 2 only if your brief names exactly one question and says step 1 ran and found no `current` dossier for that question\./, `${tree}: a documented gap starts at step 2`);
    assert.match(skill, /Briefed as that thread\? Step 2 is you\./, `${tree}: the worker does step 2 itself`);
    assert.match(skill, /Load `references\/dossier\.md` before step 3/, `${tree}: step 2 loads dossier.md`);

    const dossier = read("references/dossier.md");
    assert.match(dossier, /A reused `current` dossier skips this file\./, `${tree}: dossier.md is skipped on reuse`);
    assert.match(dossier, /^Load this when a question passed step 1's lookup with no `current` dossier and step 2's receipt check exits 0\./m, `${tree}: dossier.md is for the gap`);
  }
  for (const [file, route] of Object.entries(ROUTES)) {
    const text = readFileSync(join(EXAMPLES, file), "utf8");
    assert.ok(text.split("\n").includes(`Prompt: "${route.prompt}"`), `${file} records its prompt`);
    const want = ["research/SKILL.md", ...route.reads.research.references.map((r) => `research/references/${r}`)];
    assert.deepEqual(readsIn(text), want, `${file} reads its route, in order`);
  }
});

for (const [file, route] of Object.entries(ROUTES)) {
  for (const tree of TREES) {
    test(`AC-12-1: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
      const r = replay(tree, join(EXAMPLES, file));
      assert.equal(r.files, 1);
      for (const [skill, row] of Object.entries(r.skills)) {
        const want = route.reads[skill] ? expected(tree, skill, route.reads[skill]) : ZERO;
        assert.deepEqual(row, want, `${tree} ${file}: ${skill}`);
      }
      assert.deepEqual(r.totals, expected(tree, "research", route.reads.research), `${tree} ${file}: only research is read`);
    });
  }
}

test("AC-12-1: both routes carry the shared entry; only the gap route adds dossier.md", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((f) => replay(tree, join(EXAMPLES, f)));
    const shared = SHARED.reduce((t, rel) => t + bytes(tree, rel), 0);
    const total = (r) => r.totals.entryBytes + r.totals.referenceBytes;
    assert.equal(total(first), shared, `${tree}: reuse costs the entry alone`);
    assert.equal(total(second) - shared, bytes(tree, "research/references/dossier.md"), `${tree}: new dossier work adds dossier.md`);
    assert.deepEqual([first.skills.research.referenceReads, second.skills.research.referenceReads], [0, 1]);
  }
});

test("AC-12-1 catches: a gap route without the dossier.md read, or with it charged as an entry, no longer matches", () => {
  const tree = TREES[0];
  const replayText = (text) => {
    const dir = tmp("onrails-lean-dossier-");
    put(dir, "route.txt", text);
    return replay(tree, join(dir, "route.txt"));
  };
  const original = readFileSync(join(EXAMPLES, "second.txt"), "utf8");
  const want = expected(tree, "research", ROUTES["second.txt"].reads.research);
  const variants = {
    omitted: original.replace(/^\$ cat .*dossier\.md\n/m, ""),
    asEntry: original.replace(/^\$ cat .*dossier\.md$/m, "$ cat .agents/skills/research/SKILL.md"),
  };
  assert.notEqual(variants.omitted, original);
  assert.notEqual(variants.asEntry, original);
  const omitted = replayText(variants.omitted).skills.research;
  assert.notDeepEqual(omitted, want, "a gap route that skips dossier.md must not pass as route 2");
  assert.deepEqual(omitted, expected(tree, "research", ROUTES["first.txt"].reads.research), "without dossier.md it prices as the reuse route");
  const asEntry = replayText(variants.asEntry).skills.research;
  assert.notDeepEqual(asEntry, want, "dossier.md priced as another entry must not pass as route 2");
  assert.deepEqual([asEntry.entryReads, asEntry.referenceBytes], [2, 0]);
});
