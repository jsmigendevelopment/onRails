// #3275 slice 3: replays two saved automation cases through scripts/lean/reference-cost.mjs (unchanged), once per
// skill tree. Synthetic logs only: no scenario run, no model call, no switch set or traced.
//
// Case 1, scripts/lean/examples/automation-who-reads-it/first.txt: choosing a switch (Ping level) on Custom.
//   automation/SKILL.md                      the skill entry: step 3 "Custom?" and the switches table
// Case 2, second.txt: the same switch, then tracing which skills consume it.
//   automation/SKILL.md                      the skill entry: "Which skill reads a switch?" and its references row
//   automation/references/who-reads-it.md    "By switch": Ping level is read by notify.mjs (via ask)
// Why they differ: automation/SKILL.md loads references/who-reads-it.md only for "Tracing which skill reads a switch"
// and says it is "Not needed to read, pick or write the level". Choosing a switch stops at the entry. Both cases read
// the same entry once; case 2's extra cost is exactly the bytes of references/who-reads-it.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/automation-who-reads-it");
const TREES = [".agents/skills", ".claude/skills"];
const CASES = {
  "first.txt": { automation: { entry: 1, references: [] } },
  "second.txt": { automation: { entry: 1, references: ["who-reads-it.md"] } },
};
const ENTRY = "automation/SKILL.md";
const WHO = "automation/references/who-reads-it.md";
const ZERO = { entryReads: 0, entryBytes: 0, referenceReads: 0, referenceBytes: 0, unresolved: 0, loadWeighted: 0 };

/** UTF-8 byte size, measured from the file's text, independently of reference-cost.mjs's inventory. */
const bytes = (tree, rel) => Buffer.byteLength(readFileSync(join(REPO, tree, rel), "utf8"), "utf8");

const replay = (tree, log) => {
  const out = spawnSync(process.execPath, [SCRIPT, "--json", "--skills", join(REPO, tree), log], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
};

/** The row reference-cost.mjs should report for one skill in one case, from the case table above. */
function expected(tree, skill, step) {
  const entryBytes = step.entry * bytes(tree, `${skill}/SKILL.md`);
  const referenceBytes = step.references.reduce((t, r) => t + bytes(tree, `${skill}/references/${r}`), 0);
  const reads = step.entry + step.references.length;
  return { entryReads: step.entry, entryBytes, referenceReads: step.references.length, referenceBytes, unresolved: 0, loadWeighted: reads * bytes(tree, `${skill}/SKILL.md`) };
}

test("AC-automation-3: the case choices match the current automation skill's selection rule for who-reads-it.md", () => {
  for (const tree of TREES) {
    const skill = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const ref = readFileSync(join(REPO, tree, WHO), "utf8");
    assert.match(skill, /^Which skill reads a switch\? Load `references\/who-reads-it\.md`\.$/m, `${tree}: tracing a switch sends the read to who-reads-it.md`);
    assert.match(skill, /^3\. \*\*Custom\?\*\* Ask the switches three at a time/m, `${tree}: choosing a switch is step 3 of the entry`);
    assert.match(skill, /^\| `references\/who-reads-it\.md` \| Tracing which skill reads a switch[^|]*Not needed to read, pick or write the level\. \|$/m, `${tree}: the references row loads who-reads-it.md for tracing only`);
    assert.match(ref, /^## By switch$/m, `${tree}: who-reads-it.md maps each switch to its readers`);
    assert.match(ref, /^\| Ping level \| `notify\.mjs` \(via `ask`\) \|$/m, `${tree}: the traced switch has a reader`);
  }
});

for (const [file, route] of Object.entries(CASES)) {
  for (const tree of TREES) {
    test(`AC-automation-3: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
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

test("AC-automation-3: case 2 includes who-reads-it.md, case 1 omits it, and the signed difference is its size", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((f) => replay(tree, join(EXAMPLES, f)));
    const total = (r) => r.totals.entryBytes + r.totals.referenceBytes;
    assert.equal(total(first), bytes(tree, ENTRY), `${tree}: case 1 is the entry alone`);
    assert.equal(total(second), bytes(tree, ENTRY) + bytes(tree, WHO), `${tree}: case 2 is the entry plus who-reads-it.md`);
    assert.deepEqual([first.skills.automation.referenceReads, second.skills.automation.referenceReads], [0, 1]);
    assert.equal(total(second) - total(first), bytes(tree, WHO), `${tree}: second minus first`);
    assert.equal(total(first) - total(second), -bytes(tree, WHO), `${tree}: first minus second`);
  }
});

test("AC-automation-3 catches: a tracing case without the who-reads-it.md read, or with it charged as an entry, no longer matches", () => {
  const tree = TREES[0];
  const replayText = (text) => {
    const dir = tmp("onrails-lean-automation-who-reads-it-");
    put(dir, "case.txt", text);
    return replay(tree, join(dir, "case.txt"));
  };
  const original = readFileSync(join(EXAMPLES, "second.txt"), "utf8");
  const want = expected(tree, "automation", CASES["second.txt"].automation);
  const variants = {
    omitted: original.replace(/^\$ cat .*references\/who-reads-it\.md\n/m, ""),
    entryOnly: original.replace(/^\$ cat .*references\/who-reads-it\.md$/m, `$ cat .agents/skills/${ENTRY}`),
  };
  assert.notEqual(variants.omitted, original);
  assert.notEqual(variants.entryOnly, original);
  const omitted = replayText(variants.omitted).skills.automation;
  assert.notDeepEqual(omitted, want, "a tracing case that skips who-reads-it.md must not pass as case 2");
  assert.equal(omitted.referenceReads, 0);
  const entryOnly = replayText(variants.entryOnly);
  assert.notDeepEqual(entryOnly.skills.automation, want, "counting only the entry file must not pass as case 2");
  assert.deepEqual([entryOnly.skills.automation.entryReads, entryOnly.totals.referenceBytes], [2, 0]);
});
