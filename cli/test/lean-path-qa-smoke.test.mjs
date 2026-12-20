// #3205 slice 5 (M1): the reading up to the first check after a merge, replayed through the existing
// scripts/lean/reference-cost.mjs (unchanged) against both skill trees. Synthetic plain loop logs only: nothing is run.
//
// The two prompts, both starting at the qa skill's real entry; its Modes pick one reference and its References rows
// rule out the other:
// - first.txt, "Smoke-test #440 on the test site. Its pull request merged an hour ago.":
//     qa/SKILL.md                        the skill entry; Modes, "Smoke (after a merge): open `references/smoke.md`"
//     qa/references/smoke.md             steps 1 and 2
//     test-by-hand-as-the-user/SKILL.md  smoke step 2: the checks run "by hand as in `test-by-hand-as-the-user`"
//     qa/scripts/showboat.mjs (head)     step 2's record: the plan "format at the top of the script". A script is not in
//                                        the reader's inventory of entries and references, so it is neither priced nor
//                                        unresolved
//   The route ends at the first check, reported by ID; step 3's result is left out.
// - second.txt, "Run the acceptance step on PR #441 before it merges. Its trusted preview link is up.":
//     qa/SKILL.md                        the skill entry; Modes, "Before merge ...: open `references/pre-merge.md`"
//     qa/references/pre-merge.md         steps up to "Result comment"; the route ends at step 2, its first check
// Shared cost: the qa entry. The smoke route adds smoke.md and the test-by-hand-as-the-user entry; the before-merge
// route adds pre-merge.md instead. Neither route opens the other's reference ("Never for a smoke run" and the reverse).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/qa-smoke");
const TREES = [".agents/skills", ".claude/skills"];
const SKILL = "qa";
const REFERENCE = "smoke.md";
const HAND = "test-by-hand-as-the-user";
const ROUTES = {
  "first.txt": { prompt: "Smoke-test #440 on the test site. Its pull request merged an hour ago.", reads: { [SKILL]: { entry: 1, references: [REFERENCE] }, [HAND]: { entry: 1, references: [] } } },
  "second.txt": { prompt: "Run the acceptance step on PR #441 before it merges. Its trusted preview link is up.", reads: { [SKILL]: { entry: 1, references: ["pre-merge.md"] } } },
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
  const entry = bytes(tree, `${skill}/SKILL.md`);
  const referenceBytes = step.references.reduce((t, r) => t + bytes(tree, `${skill}/references/${r}`), 0);
  const reads = step.entry + step.references.length;
  return { entryReads: step.entry, entryBytes: step.entry * entry, referenceReads: step.references.length, referenceBytes, unresolved: 0, loadWeighted: reads * entry };
}

/** Throws unless `report` accounts for exactly the route's reads, skill by skill, with nothing charged elsewhere. */
function assertRoute(report, tree, route) {
  assert.equal(report.files, 1);
  for (const [skill, row] of Object.entries(report.skills)) {
    assert.deepEqual(row, route.reads[skill] ? expected(tree, skill, route.reads[skill]) : ZERO, `${tree}: ${skill}`);
  }
  const rows = Object.entries(route.reads).map(([s, step]) => expected(tree, s, step));
  for (const key of Object.keys(ZERO)) assert.equal(report.totals[key], rows.reduce((t, r) => t + r[key], 0), `${tree}: total ${key}`);
}

test("AC-12-5: the routes follow the current qa entry and smoke reference", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, `${SKILL}/SKILL.md`), "utf8");
    assert.match(entry, /^\*\*Smoke\*\* \(after a merge\): open `references\/smoke\.md` and follow it step by step\./m, `${tree}: the smoke mode selects the reference`);
    assert.match(entry, /^\*\*Before merge\*\* \(the coordinator's acceptance step\): open `references\/pre-merge\.md`/m, `${tree}: the before-merge mode selects pre-merge.md`);
    assert.match(entry, /^\| `references\/smoke\.md` \| A smoke run: QA of a merged change on the test environment\. Never for a before-merge run\. \|$/m, `${tree}: a before-merge run skips smoke.md`);
    assert.match(entry, /^\| `references\/pre-merge\.md` \| .*Never for a smoke run\. \|$/m, `${tree}: a smoke run skips pre-merge.md`);
    const ref = readFileSync(join(REPO, tree, `${SKILL}/references/${REFERENCE}`), "utf8");
    assert.match(ref, /^1\. Open the \*\*test environment\*\*/m);
    assert.match(ref, /^2\. Run the main flow from `docs\/vision\.md`, plus the merged issue's `agent` checks, by hand as in `test-by-hand-as-the-user`\. Report each by ID\.$/m, `${tree}: step 2 is the first check, by hand`);
    assert.match(ref, /write the run as a plan \(format at the top of the script\), then `node \.agents\/skills\/qa\/scripts\/showboat\.mjs/, `${tree}: the record's format lives in the script`);
    assert.doesNotMatch(ref, /\]\([^)]*\.md\)/, "the reference links no further file to open");
    assert.match(readFileSync(join(REPO, tree, `${SKILL}/scripts/showboat.mjs`), "utf8").split("\n").slice(0, 30).join("\n"), /^\/\/ Plan: /m, `${tree}: the plan format is in the first 30 lines`);
  }
  for (const [file, route] of Object.entries(ROUTES)) {
    const lines = readFileSync(join(EXAMPLES, file), "utf8").split("\n").filter(Boolean);
    assert.ok(lines.includes(`Prompt: "${route.prompt}"`), `${file} records its prompt`);
    assert.equal(lines.find((l) => l.startsWith("$ ")), `$ cat .agents/skills/${SKILL}/SKILL.md`, `${file} starts at the real entry`);
    assert.ok(lines.every((l) => l.startsWith("$ ") || !/^[$+{[]/.test(l)), `${file}: plain loop log, only \`$ \` lines are calls`);
  }
});

for (const [file, route] of Object.entries(ROUTES)) {
  for (const tree of TREES) {
    test(`AC-12-5: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
      assertRoute(replay(tree, join(EXAMPLES, file)), tree, route);
    });
  }
}

test("AC-12-5: both routes pay the qa entry; smoke adds smoke.md and the hand-test entry, before merge adds pre-merge.md", () => {
  for (const tree of TREES) {
    const [first, second] = Object.keys(ROUTES).map((f) => replay(tree, join(EXAMPLES, f)).totals);
    const shared = bytes(tree, `${SKILL}/SKILL.md`);
    assert.equal(first.entryBytes + first.referenceBytes - shared, bytes(tree, `${SKILL}/references/${REFERENCE}`) + bytes(tree, `${HAND}/SKILL.md`));
    assert.equal(second.entryBytes + second.referenceBytes - shared, bytes(tree, `${SKILL}/references/pre-merge.md`));
    assert.deepEqual([first.entryReads, first.referenceReads, second.entryReads, second.referenceReads], [2, 1, 1, 1]);
  }
});

test("AC-12-5: the showboat script read is neither priced nor unresolved", () => {
  const dir = tmp("onrails-lean-smoke-script-");
  const original = readFileSync(join(EXAMPLES, "first.txt"), "utf8");
  const without = original.replace(/^\$ sed .*showboat\.mjs\n/m, "");
  assert.notEqual(without, original);
  put(dir, "without.txt", without);
  for (const tree of TREES) assert.deepEqual(replay(tree, join(dir, "without.txt")), replay(tree, join(EXAMPLES, "first.txt")));
});

test("AC-12-5 catches: a smoke route that skips smoke.md, or bills it as a skill entry", () => {
  const dir = tmp("onrails-lean-smoke-");
  const original = readFileSync(join(EXAMPLES, "first.txt"), "utf8");
  const variants = {
    omitted: original.replace(/^\$ cat .*smoke\.md\n/m, ""),
    asEntry: original.replace(/^\$ cat .*smoke\.md$/m, `$ cat .agents/skills/${SKILL}/SKILL.md`),
  };
  for (const [name, text] of Object.entries(variants)) {
    assert.notEqual(text, original, name);
    put(dir, `${name}.txt`, text);
    for (const tree of TREES) {
      assert.throws(() => assertRoute(replay(tree, join(dir, `${name}.txt`)), tree, ROUTES["first.txt"]), /referenceReads|entryReads/, `${tree}: ${name}`);
    }
  }
  for (const tree of TREES) assertRoute(replay(tree, join(EXAMPLES, "first.txt")), tree, ROUTES["first.txt"]);
});
