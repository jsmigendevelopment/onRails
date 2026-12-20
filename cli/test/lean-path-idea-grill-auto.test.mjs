// #3200 slice 2: replays two saved idea kickoff routes that differ only in the owner's grill choice, through
// scripts/lean/reference-cost.mjs (unchanged), once per skill tree. Synthetic logs only: no scenario run, no model call.
//
// Both routes: a new project, no profile, Recommended automation level, preflight passes, the voice input is already
// recorded, and a yes to the strongest-model question at step 0. Each route stops at the end of the product grill (step 2):
// naming (step 5) is another slice and is left out of both.
//
// Route 1, scripts/lean/examples/idea-grill-auto/first.txt: the owner chooses automatic discovery (auto grill).
//   idea/SKILL.md                       the skill entry
//   automation/SKILL.md                 step 0, the level question: "(see `automation`)", and the entry's "Each step names
//                                       the skill to open. Open it before the step"
//   idea/references/grill.md            step 2: "Open `references/grill.md` and run its product topics"
//   idea/references/grill-auto.md       step 2: "Auto grill? It loads `references/grill-auto.md`" (and grill.md's "Full or auto")
//   routing/references/auto-grill.md    grill-auto step 1: recommend the run "from `routing`'s `references/auto-grill.md`";
//                                       the strongest-model answer is saved at step 0, so no routing entry read is needed
// Route 2, second.txt: the owner wants an interactive discussion (full grill, grill.md's default).
//   idea/SKILL.md, automation/SKILL.md, idea/references/grill.md, as above; grill.md asks round by round, so neither
//   grill-auto.md nor the routing table is opened.
// Shared cost: idea/SKILL.md, automation/SKILL.md and idea/references/grill.md, one read each on both routes. The routes
// differ by exactly grill-auto.md and routing's auto-grill.md. Background sub-agents (competitor scan, wireframes, name
// shortlist) run under the live-thread rule, so their reads are in their own logs on both routes, not in these.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/idea-grill-auto");
const TREES = [".agents/skills", ".claude/skills"];
const ROUTES = {
  "first.txt": {
    idea: { entry: 1, references: ["grill.md", "grill-auto.md"] },
    automation: { entry: 1, references: [] },
    routing: { entry: 0, references: ["auto-grill.md"] },
  },
  "second.txt": {
    idea: { entry: 1, references: ["grill.md"] },
    automation: { entry: 1, references: [] },
  },
};
const SHARED = ["idea/SKILL.md", "automation/SKILL.md", "idea/references/grill.md"];
const AUTO_ONLY = ["idea/references/grill-auto.md", "routing/references/auto-grill.md"];
const ZERO = { entryReads: 0, entryBytes: 0, referenceReads: 0, referenceBytes: 0, unresolved: 0, loadWeighted: 0 };

/** UTF-8 byte size, measured from the file's text, independently of reference-cost.mjs's inventory. */
const bytes = (tree, rel) => Buffer.byteLength(readFileSync(join(REPO, tree, rel), "utf8"), "utf8");
const sum = (tree, rels) => rels.reduce((t, rel) => t + bytes(tree, rel), 0);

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

test("AC-12-2: the route choices match the current idea skill, grill, auto grill and routing references", () => {
  for (const tree of TREES) {
    const skill = readFileSync(join(REPO, tree, "idea/SKILL.md"), "utf8");
    const grill = readFileSync(join(REPO, tree, "idea/references/grill.md"), "utf8");
    const auto = readFileSync(join(REPO, tree, "idea/references/grill-auto.md"), "utf8");
    const routing = readFileSync(join(REPO, tree, "routing/references/auto-grill.md"), "utf8");
    const step = (n) => skill.split("\n").find((l) => l.startsWith(`${n}. `)) ?? "";
    assert.match(skill, /\*\*Each step names the skill to open\.\*\* Open it before the step/, `${tree}: named skills are opened`);
    assert.match(skill, /\*\*Then ask the first question: the automation level\*\* \(see `automation`\)/, `${tree}: step 0 names automation`);
    assert.match(skill, /\*\*Then ask: "Full grill or auto grill\?"\*\*/, `${tree}: step 0 asks the grill choice`);
    assert.match(step(2), /Open `references\/grill\.md` and run its product topics\. Auto grill\? It loads `references\/grill-auto\.md`/, `${tree}: step 2 opens grill.md, and grill-auto.md only for auto grill`);
    assert.match(skill, /\| `references\/grill-auto\.md` \| The person chose auto grill/, `${tree}: the references row agrees`);
    assert.match(grill, /- \*\*Full grill\*\* \(the default\): you ask, round by round, as below\./, `${tree}: full grill stays in grill.md`);
    assert.match(grill, /- \*\*Auto grill:\*\*[^\n]*Load `idea`'s `references\/grill-auto\.md` and follow it\./, `${tree}: grill.md sends auto grill to grill-auto.md`);
    assert.match(auto, /## 1\. Recommend a high-end run[\s\S]*?from `routing`'s `references\/auto-grill\.md`\./, `${tree}: grill-auto step 1 reads routing's auto-grill.md`);
    assert.match(routing, /^Load this to choose an auto grill run's model and effort/m, `${tree}: routing's auto-grill.md is for this choice`);
  }
});

for (const [file, route] of Object.entries(ROUTES)) {
  for (const tree of TREES) {
    test(`AC-12-2: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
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

test("AC-12-2: both routes carry the shared entries and grill.md; only the auto route adds grill-auto.md and routing's table", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((f) => replay(tree, join(EXAMPLES, f)));
    const shared = sum(tree, SHARED);
    assert.equal(second.totals.entryBytes + second.totals.referenceBytes, shared);
    assert.equal(first.totals.entryBytes + first.totals.referenceBytes - shared, sum(tree, AUTO_ONLY));
    assert.deepEqual([first.totals.entryReads, second.totals.entryReads], [2, 2]);
    assert.deepEqual([first.totals.referenceReads, second.totals.referenceReads], [3, 1]);
  }
});

test("AC-12-2 catches: an auto route without the grill-auto read, or with it charged as an entry, no longer matches", () => {
  const tree = TREES[0];
  const replayText = (text) => {
    const dir = tmp("onrails-lean-grill-auto-");
    put(dir, "route.txt", text);
    return replay(tree, join(dir, "route.txt"));
  };
  const original = readFileSync(join(EXAMPLES, "first.txt"), "utf8");
  const want = expected(tree, "idea", ROUTES["first.txt"].idea);
  const variants = {
    omitted: original.replace(/^\$ cat .*grill-auto\.md\n/m, ""),
    asEntry: original.replace(/^\$ cat .*grill-auto\.md$/m, "$ cat .agents/skills/idea/SKILL.md"),
  };
  assert.notEqual(variants.omitted, original);
  assert.notEqual(variants.asEntry, original);
  const omitted = replayText(variants.omitted).skills.idea;
  assert.notDeepEqual(omitted, want, "an auto route that skips grill-auto.md must not pass as route 1");
  assert.equal(omitted.referenceReads, 1);
  const asEntry = replayText(variants.asEntry);
  assert.notDeepEqual(asEntry.skills.idea, want, "grill-auto.md priced as another entry must not pass as route 1");
  assert.deepEqual([asEntry.skills.idea.entryReads, asEntry.skills.idea.referenceBytes], [2, bytes(tree, "idea/references/grill.md")]);
});
