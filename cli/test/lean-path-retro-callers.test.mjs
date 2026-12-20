// #3273 slice 1: replays two saved retro routes from the same entry through the point where they part, through
// scripts/lean/reference-cost.mjs (unchanged), once per skill tree. Synthetic logs only: no scenario run, no model call.
//
// Both routes open the retro skill's entry and read its Scope table and Callers section.
// Route 1, scripts/lean/examples/retro-callers/first.txt: a direct retrospective. The person typed "retro", so the
// retro has started and its scope is chosen.
//   retro/SKILL.md                     the skill entry
//   (Callers: "Deciding whether or when to start a retro? Follow references/callers.md" does not fit: nothing is
//   being decided, so callers.md stays closed and the route goes on to step 1)
// Route 2, second.txt: deciding when one is due. The loop's sweep must decide whether to start a retro.
//   retro/SKILL.md                     the skill entry
//   retro/references/callers.md        Callers sends a caller deciding whether or when to start one there, and the
//                                      references row "You are deciding whether or when to start a retro" agrees
// Why they differ: only a caller still deciding needs each caller's schedule and the sweep's due rule; a retro the
// person already started skips that. Shared cost: retro/SKILL.md, read once on each route. Route 2 adds callers.md
// only, so the signed difference (second minus first) is callers.md's UTF-8 size. Both routes stop where they part.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/retro-callers");
const TREES = [".agents/skills", ".claude/skills"];
const ROUTES = {
  "first.txt": { retro: { entry: 1, references: [] } },
  "second.txt": { retro: { entry: 1, references: ["callers.md"] } },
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
  const entryBytes = step.entry * bytes(tree, `${skill}/SKILL.md`);
  const referenceBytes = step.references.reduce((t, r) => t + bytes(tree, `${skill}/references/${r}`), 0);
  const reads = step.entry + step.references.length;
  return { entryReads: step.entry, entryBytes, referenceReads: step.references.length, referenceBytes, unresolved: 0, loadWeighted: reads * bytes(tree, `${skill}/SKILL.md`) };
}

test("AC-retro-1: the route choices match the current retro skill's selection rule for callers.md", () => {
  for (const tree of TREES) {
    const skill = readFileSync(join(REPO, tree, "retro/SKILL.md"), "utf8");
    assert.match(skill, /^- Deciding whether or when to start a retro\? Follow `references\/callers\.md`/m, `${tree}: Callers sends a deciding caller to callers.md`);
    assert.match(skill, /\| `references\/callers\.md` \| You are deciding whether or when to start a retro \(Callers\)\. \|/, `${tree}: the references row agrees`);
    assert.match(skill, /Load a file only when its row fits\./, `${tree}: a reference loads only when its row fits`);
    assert.match(skill, /^\| thread \| This conversation/m, `${tree}: a direct retro of this conversation has the thread scope`);

    const callers = readFileSync(join(REPO, tree, "retro/references/callers.md"), "utf8");
    assert.match(callers, /Read this only when you are deciding whether or when to start a retrospective/, `${tree}: callers.md is only for deciding`);
    assert.match(callers, /`scripts\/retro-due\.mjs sweep` prints `due --since <time>`/, `${tree}: callers.md holds the sweep's due rule`);
    assert.doesNotMatch(callers, /references\/[a-z-]+\.md/, `${tree}: callers.md sends nowhere else, so route 2 needs no further read`);
  }
});

for (const [file, route] of Object.entries(ROUTES)) {
  for (const tree of TREES) {
    test(`AC-retro-1: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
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

test("AC-retro-1: both routes carry the shared entry; only the deciding route adds callers.md, the signed difference", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((f) => replay(tree, join(EXAMPLES, f)));
    const total = (r) => r.totals.entryBytes + r.totals.referenceBytes;
    const entry = bytes(tree, "retro/SKILL.md");
    assert.equal(total(first), entry, `${tree}: a direct retro costs the entry alone`);
    assert.equal(total(second), entry + bytes(tree, "retro/references/callers.md"), `${tree}: deciding costs entry plus callers.md`);
    assert.equal(total(second) - total(first), bytes(tree, "retro/references/callers.md"), `${tree}: signed difference`);
    assert.deepEqual([first.skills.retro.referenceReads, second.skills.retro.referenceReads], [0, 1]);
  }
});

test("AC-retro-1 catches: a deciding route without the callers.md read, or with it charged as an entry, no longer matches", () => {
  const tree = TREES[0];
  const replayText = (text) => {
    const dir = tmp("onrails-lean-retro-callers-");
    put(dir, "route.txt", text);
    return replay(tree, join(dir, "route.txt"));
  };
  const original = readFileSync(join(EXAMPLES, "second.txt"), "utf8");
  const want = expected(tree, "retro", ROUTES["second.txt"].retro);
  const variants = {
    omitted: original.replace(/^\$ cat .*callers\.md\n/m, ""),
    asEntry: original.replace(/^\$ cat .*callers\.md$/m, "$ cat .agents/skills/retro/SKILL.md"),
  };
  assert.notEqual(variants.omitted, original);
  assert.notEqual(variants.asEntry, original);
  const omitted = replayText(variants.omitted).skills.retro;
  assert.notDeepEqual(omitted, want, "a deciding route that skips callers.md must not pass as route 2");
  assert.equal(omitted.referenceReads, 0);
  const asEntry = replayText(variants.asEntry);
  assert.notDeepEqual(asEntry.skills.retro, want, "callers.md priced as another entry must not pass as route 2");
  assert.deepEqual([asEntry.skills.retro.entryReads, asEntry.totals.referenceBytes], [2, 0]);
});
