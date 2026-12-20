// #3275 slice 2: replays two saved automation cases through scripts/lean/reference-cost.mjs (unchanged), once per
// skill tree. Synthetic logs only: no scenario run, no model call, no confirmation asked or answered.
//
// Case 1, scripts/lean/examples/automation-full/first.txt: an ordinary confirmation on Recommended automation.
//   automation/SKILL.md                  the skill entry: "Recommended and Hands-on keep every wait"
// Case 2, second.txt: the same confirmation on Full automation, with the Full decision rules applied.
//   automation/SKILL.md                  the skill entry: "One rule for every skill" and its references row
//   automation/references/full.md        "The override": the recommended pick, "AI pick, not reviewed", an FYI line
// Why they differ: automation/SKILL.md loads references/full.md only "On Full, when a skill says to ask, wait,
// confirm, offer or wait for a yes". Below Full the wait is kept, so case 1 stops at the entry. Both cases read the
// same entry once; case 2's extra cost is exactly the bytes of references/full.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/automation-full");
const TREES = [".agents/skills", ".claude/skills"];
const CASES = {
  "first.txt": { automation: { entry: 1, references: [] } },
  "second.txt": { automation: { entry: 1, references: ["full.md"] } },
};
const ENTRY = "automation/SKILL.md";
const FULL = "automation/references/full.md";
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

test("AC-automation-2: the case choices match the current automation skill's selection rule for full.md", () => {
  for (const tree of TREES) {
    const skill = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const ref = readFileSync(join(REPO, tree, FULL), "utf8");
    assert.match(skill, /\*\*One rule for every skill:\*\* `references\/full\.md`\. Any ask, wait, confirm or offer becomes the recommended pick/, `${tree}: Full sends a confirmation to full.md`);
    assert.match(skill, /^Recommended and Hands-on keep every wait\.$/m, `${tree}: below Full the confirmation waits`);
    assert.match(skill, /^\| `references\/full\.md` \| On Full, when a skill says to ask, wait, confirm, offer or wait for a yes;/m, `${tree}: the references row loads full.md on Full only`);
    assert.match(ref, /^## The override$/m, `${tree}: full.md holds the override`);
    assert.match(ref, /to \*\*ask, wait, confirm, offer, or wait for approval or a yes\*\* becomes:/, `${tree}: the override covers a confirmation`);
  }
});

for (const [file, route] of Object.entries(CASES)) {
  for (const tree of TREES) {
    test(`AC-automation-2: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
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

test("AC-automation-2: case 2 includes full.md, case 1 omits it, and the signed difference is full.md's size", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((f) => replay(tree, join(EXAMPLES, f)));
    const total = (r) => r.totals.entryBytes + r.totals.referenceBytes;
    assert.equal(total(first), bytes(tree, ENTRY), `${tree}: case 1 is the entry alone`);
    assert.equal(total(second), bytes(tree, ENTRY) + bytes(tree, FULL), `${tree}: case 2 is the entry plus full.md`);
    assert.deepEqual([first.skills.automation.referenceReads, second.skills.automation.referenceReads], [0, 1]);
    assert.equal(total(second) - total(first), bytes(tree, FULL), `${tree}: second minus first`);
    assert.equal(total(first) - total(second), -bytes(tree, FULL), `${tree}: first minus second`);
  }
});

test("AC-automation-2 catches: a Full case without the full.md read, or with it charged as an entry, no longer matches", () => {
  const tree = TREES[0];
  const replayText = (text) => {
    const dir = tmp("onrails-lean-automation-full-");
    put(dir, "case.txt", text);
    return replay(tree, join(dir, "case.txt"));
  };
  const original = readFileSync(join(EXAMPLES, "second.txt"), "utf8");
  const want = expected(tree, "automation", CASES["second.txt"].automation);
  const variants = {
    omitted: original.replace(/^\$ cat .*references\/full\.md\n/m, ""),
    entryOnly: original.replace(/^\$ cat .*references\/full\.md$/m, `$ cat .agents/skills/${ENTRY}`),
  };
  assert.notEqual(variants.omitted, original);
  assert.notEqual(variants.entryOnly, original);
  const omitted = replayText(variants.omitted).skills.automation;
  assert.notDeepEqual(omitted, want, "a Full case that skips full.md must not pass as case 2");
  assert.equal(omitted.referenceReads, 0);
  const entryOnly = replayText(variants.entryOnly);
  assert.notDeepEqual(entryOnly.skills.automation, want, "counting only the entry file must not pass as case 2");
  assert.deepEqual([entryOnly.skills.automation.entryReads, entryOnly.totals.referenceBytes], [2, 0]);
});
