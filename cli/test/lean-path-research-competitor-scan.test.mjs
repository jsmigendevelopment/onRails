// #3203 slice 5: replays two saved research routes through scripts/lean/reference-cost.mjs (unchanged), once per
// skill tree, so the competitor scan is priced separately from a lookup. Synthetic logs only: no scenario run, no
// model call.
//
// Route 1, scripts/lean/examples/research-competitor-scan/first.txt: a question about an existing decision.
//   research/SKILL.md                          the skill entry; step 1's lookup is a hit ("Reuse each `current`
//                                              dossier and finish that question here"), so no step 2 worker starts
//   (dossier.md loads only "before step 3", competitor-scan.md only for a competitor scan: neither is opened)
// Route 2, second.txt: a request to compare competing products, repo mode, below Full.
//   research/SKILL.md                          the skill entry; "Competitor scan" step 0 uses step 0 above, in the entry
//   research/references/competitor-scan.md     "Steps 1 to 7 are in `references/competitor-scan.md`" and its row,
//                                              "Running a competitor scan (steps 1 to 7)"
//   The route stops after step 4 (the gaps). Steps 1 to 4 name no further kit file; step 5's write is not counted.
// Shared cost: research/SKILL.md, read once on each route. Route 2 adds competitor-scan.md, charged as a reference.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/research-competitor-scan");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "research/SKILL.md";
const SCAN = "research/references/competitor-scan.md";
const ROUTES = {
  "first.txt": { research: { entry: 1, references: [] } },
  "second.txt": { research: { entry: 1, references: ["competitor-scan.md"] } },
};
const ZERO = { entryReads: 0, entryBytes: 0, referenceReads: 0, referenceBytes: 0, unresolved: 0, loadWeighted: 0 };

/** UTF-8 byte size, measured from the file's text and cross-checked against its stat size, independently of the reader. */
function bytes(tree, rel) {
  const path = join(REPO, tree, rel);
  const size = Buffer.byteLength(readFileSync(path, "utf8"), "utf8");
  assert.equal(size, statSync(path).size, `${tree}/${rel} is valid UTF-8 of its stat size`);
  return size;
}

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

/** The kit files a saved log reads, in order, as "<skill>/<file>". Other lines are the route's notes. */
const readsIn = (file) =>
  readFileSync(join(EXAMPLES, file), "utf8").split("\n").filter((l) => l.startsWith("$ ")).map((line) => {
    const m = /^\$ cat \.agents\/skills\/(.+)$/.exec(line);
    assert.ok(m, `every command is a plain read of a public kit file: ${line}`);
    return m[1];
  });

test("AC-12-5: the route choices match the current research skill and its competitor-scan reference", () => {
  for (const tree of TREES) {
    const skill = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const scan = readFileSync(join(REPO, tree, SCAN), "utf8");
    // Route 1: a lookup hit ends the question at step 1; dossier.md waits for step 3.
    assert.match(skill, /Exit 0 is a hit/, `${tree}: exit 0 is a hit`);
    assert.match(skill, /Reuse each `current` dossier and finish that question here\./, `${tree}: a hit finishes at step 1`);
    assert.match(skill, /Only questions without a `current` dossier go to step 2\./, `${tree}: a hit starts no step 2 worker`);
    assert.match(skill, /Load `references\/dossier\.md` before step 3/, `${tree}: dossier.md waits for step 3`);
    // Route 2: the entry's "Competitor scan" section sends steps 1 to 7 to competitor-scan.md.
    const section = skill.slice(skill.indexOf("## Competitor scan"), skill.indexOf("## References"));
    assert.match(section, /^0\. \*\*Use step 0 above\.\*\*/m, `${tree}: the scan's step 0 is in the entry`);
    assert.match(section, /Steps 1 to 7 are in `references\/competitor-scan\.md`\./, `${tree}: the scan's steps are in the reference`);
    assert.match(skill, /\| `references\/competitor-scan\.md` \| Running a competitor scan \(steps 1 to 7\)\. \|/, `${tree}: the references row agrees`);
    // Steps 1 to 4 of the scan name no further kit file, so the route through step 4 reads nothing else.
    const steps = scan.split("\n").filter((l) => /^[1-4]\. /.test(l));
    assert.equal(steps.length, 4, `${tree}: competitor-scan.md has steps 1 to 4`);
    for (const line of steps) assert.doesNotMatch(line, /references\/|[\w-]+\.(md|json)\b/, `${tree}: "${line.slice(0, 40)}" names no kit file`);
    assert.match(scan, /^5\. \*\*Write it\*\* from the template/m, `${tree}: writing starts at step 5, after the route ends`);
  }
  assert.deepEqual(readsIn("first.txt"), [ENTRY]);
  assert.deepEqual(readsIn("second.txt"), [ENTRY, SCAN]);
});

for (const [file, route] of Object.entries(ROUTES)) {
  for (const tree of TREES) {
    test(`AC-12-5: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
      const r = replay(tree, join(EXAMPLES, file));
      assert.equal(r.files, 1);
      for (const [skill, row] of Object.entries(r.skills)) {
        const want = route[skill] ? expected(tree, skill, route[skill]) : ZERO;
        assert.deepEqual(row, want, `${tree} ${file}: ${skill}`);
      }
      assert.deepEqual(r.totals, expected(tree, "research", route.research), `${tree} ${file}: only research is read`);
    });
  }
}

test("AC-12-5: both routes carry the shared entry; only the scan adds competitor-scan.md, as a reference", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((f) => replay(tree, join(EXAMPLES, f)).totals);
    const total = (t) => t.entryBytes + t.referenceBytes;
    assert.equal(total(first), bytes(tree, ENTRY), `${tree}: the lookup costs the entry alone`);
    assert.equal(total(second) - total(first), bytes(tree, SCAN), `${tree}: the scan adds exactly competitor-scan.md`);
    assert.deepEqual([first.entryBytes, second.entryBytes], [bytes(tree, ENTRY), bytes(tree, ENTRY)], `${tree}: one entry read each`);
    assert.equal(second.referenceBytes, bytes(tree, SCAN), `${tree}: competitor-scan.md is billed as a reference`);
  }
});

test("AC-12-5 catches: a scan route without the competitor-scan.md read, or with it charged as an entry, no longer matches", () => {
  const dir = tmp("onrails-lean-competitor-scan-");
  const original = readFileSync(join(EXAMPLES, "second.txt"), "utf8");
  const variants = {
    omitted: original.replace(/^\$ cat .*competitor-scan\.md\n/m, ""),
    asEntry: original.replace(/^\$ cat .*competitor-scan\.md$/m, "$ cat .agents/skills/research/SKILL.md"),
  };
  for (const [name, text] of Object.entries(variants)) {
    assert.notEqual(text, original, `${name} changes the log`);
    put(dir, `${name}.txt`, text);
  }
  for (const tree of TREES) {
    const want = expected(tree, "research", ROUTES["second.txt"].research);
    const omitted = replay(tree, join(dir, "omitted.txt")).skills.research;
    assert.notDeepEqual(omitted, want, `${tree}: a scan that skips competitor-scan.md must not pass as route 2`);
    assert.equal(omitted.referenceBytes, 0);
    const asEntry = replay(tree, join(dir, "asEntry.txt")).skills.research;
    assert.notDeepEqual(asEntry, want, `${tree}: competitor-scan.md priced as another entry must not pass as route 2`);
    assert.deepEqual([asEntry.entryReads, asEntry.entryBytes, asEntry.referenceBytes], [2, 2 * bytes(tree, ENTRY), 0]);
  }
});
