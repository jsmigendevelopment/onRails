// #3272 slice 1: replays two saved issues routes through scripts/lean/reference-cost.mjs (unchanged), once per skill
// tree, to show the extra reading a refused Size line adds. Synthetic logs only: no scenario run, no model call.
//
// Both routes start at the same entry and match up to the size check in step 6:
//   issues/SKILL.md                      the skill entry; step 6, the issue already has its Complexity and Size lines
//   (check-issue-size.mjs on docs/issues) a script run, not a skill-file read, so it costs nothing here
// Case 1, scripts/lean/examples/issues-sizing/first.txt: reading an existing estimate. The check accepts the line,
//   so nothing sends the builder to the sizing reference. Route ends.
// Case 2, second.txt: correcting a refused size line. Step 6, "It refused a line? Load `references/sizing.md`":
//   issues/references/sizing.md          "Correcting a refused line", then the check runs again and passes
// Why they differ: only a refusal (or scoring a new complexity, which neither case does) selects sizing.md. Both cases
// use local issue files, not `--github`, so neither reads references/consistency.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/issues-sizing");
const TREES = [".agents/skills", ".claude/skills"];
const ROUTES = {
  "first.txt": { issues: { entry: 1, references: [] } },
  "second.txt": { issues: { entry: 1, references: ["sizing.md"] } },
};
const SHARED = ["issues/SKILL.md"];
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

test("AC-issues-1: the route choices match the current issues skill and its sizing reference", () => {
  for (const tree of TREES) {
    const skill = readFileSync(join(REPO, tree, "issues/SKILL.md"), "utf8");
    const sizing = readFileSync(join(REPO, tree, "issues/references/sizing.md"), "utf8");
    assert.match(skill, /\*\*Check:\*\* `node \.agents\/skills\/issues\/scripts\/check-issue-size\.mjs docs\/issues\/\*\.md`/, `${tree}: step 6 runs the size check on local issue files`);
    assert.match(skill, /It refused a line\? Load `references\/sizing\.md`, fix the line or split the issue, and run it again\./, `${tree}: a refusal selects sizing.md`);
    assert.match(skill, /\| `references\/sizing\.md` \| Step 6: scoring an issue's complexity, or correcting a Size line the check refused\. \|/, `${tree}: the references row names both triggers`);
    assert.match(sizing, /^## Correcting a refused line$/m, `${tree}: sizing.md holds the correction route`);
    assert.match(sizing, /\| `Size: 300 lines · tests: about 200` \| fails: a second estimate after a `·` \|/, `${tree}: case 2's line is one the check refuses`);
    assert.match(sizing, /\| `Size: about 400 lines · cli\/test` \| passes \|/, `${tree}: case 1's line is one the check accepts`);
  }
});

for (const [file, route] of Object.entries(ROUTES)) {
  for (const tree of TREES) {
    test(`AC-issues-1: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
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

test("AC-issues-1: both cases carry the same issues entry; only the refused line adds sizing.md, by its exact size", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((f) => replay(tree, join(EXAMPLES, f)));
    const shared = SHARED.reduce((t, rel) => t + bytes(tree, rel), 0);
    const total = (r) => r.totals.entryBytes + r.totals.referenceBytes;
    assert.equal(total(first), shared, `${tree}: case 1 is the entry alone`);
    assert.equal(total(second) - total(first), bytes(tree, "issues/references/sizing.md"), `${tree}: signed difference is +sizing.md`);
    assert.ok(total(second) > total(first));
    assert.deepEqual([first.totals.entryReads, second.totals.entryReads], [1, 1]);
    assert.deepEqual([first.totals.referenceReads, second.totals.referenceReads], [0, 1]);
  }
});

test("AC-issues-1 catches: a refusal without the sizing read, or only the entry counted, no longer matches", () => {
  const tree = TREES[0];
  const replayText = (text) => {
    const dir = tmp("onrails-lean-issues-sizing-");
    put(dir, "route.txt", text);
    return replay(tree, join(dir, "route.txt"));
  };
  const original = readFileSync(join(EXAMPLES, "second.txt"), "utf8");
  const want = expected(tree, "issues", ROUTES["second.txt"].issues);
  const variants = {
    omitted: original.replace(/^\$ cat .*sizing\.md\n/m, ""),
    asEntry: original.replace(/^\$ cat .*sizing\.md$/m, "$ cat .agents/skills/issues/SKILL.md"),
  };
  assert.notEqual(variants.omitted, original);
  assert.notEqual(variants.asEntry, original);
  const omitted = replayText(variants.omitted).skills.issues;
  assert.notDeepEqual(omitted, want, "a refusal that skips sizing.md must not pass as case 2");
  assert.equal(omitted.referenceReads, 0);
  const asEntry = replayText(variants.asEntry);
  assert.notDeepEqual(asEntry.skills.issues, want, "sizing.md priced as another entry must not pass as case 2");
  assert.deepEqual([asEntry.skills.issues.entryReads, asEntry.totals.referenceBytes], [2, 0]);
});
