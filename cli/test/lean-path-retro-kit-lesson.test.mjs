// #3273 slice 2: replays two saved retro routes from the same entry through the point where they part, through
// scripts/lean/reference-cost.mjs (unchanged), once per skill tree. Synthetic logs only: no scenario run, no model
// call, and neither route sends a message, files an issue or stages a lesson.
//
// Both routes open the retro skill's entry and reach step 4, where Routing sets where the finding belongs.
// Route 1, scripts/lean/examples/retro-kit-lesson/first.txt: a project finding, a broken link in this project's docs.
//   retro/SKILL.md                     the skill entry
//   (Routing: "A problem in this app (its code, tests, docs, checks or setup)" gives belongs: project, which goes to a
//   project issue with the issues skill. The references row for kit-lesson.md, "A finding has belongs: kit", does
//   not fit, so kit-lesson.md stays closed and the route ends at that split)
// Route 2, second.txt: a lesson that belongs in the kit, a missing step in a template the kit ships.
//   retro/SKILL.md                     the skill entry
//   retro/references/kit-lesson.md     Routing's "A flaw in the kit itself (... a template)" gives belongs: kit and
//                                      says to stage it with references/kit-lesson.md; the references row agrees
// Why they differ: only a kit finding needs the local staging steps (the lesson record's keys, the stage command, what
// to write as the link); a project finding becomes an ordinary project issue. Shared cost: retro/SKILL.md, read once
// on each route. Route 2 adds kit-lesson.md only, so the signed difference (second minus first) is kit-lesson.md's
// UTF-8 size. kit-lesson.md names no other reference, so route 2 needs no further kit read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";
import { countCall, emptyCosts, kitFiles } from "../../scripts/lean/reference-cost.mjs";
import { callsInLine, skillNames } from "../../scripts/lean/usage.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/retro-kit-lesson");
const TREES = [".agents/skills", ".claude/skills"];
const ROUTES = {
  "first.txt": { retro: { entry: 1, references: [] } },
  "second.txt": { retro: { entry: 1, references: ["kit-lesson.md"] } },
};
const PATHS = {
  "first.txt": ["retro/SKILL.md"],
  "second.txt": ["retro/SKILL.md", "retro/references/kit-lesson.md"],
};
const ZERO = { entryReads: 0, entryBytes: 0, referenceReads: 0, referenceBytes: 0, unresolved: 0, loadWeighted: 0 };

/** UTF-8 byte size, measured from the file's text, independently of reference-cost.mjs's inventory. */
const bytes = (tree, rel) => Buffer.byteLength(readFileSync(join(REPO, tree, rel), "utf8"), "utf8");

const replay = (tree, log) => {
  const out = spawnSync(process.execPath, [SCRIPT, "--json", "--skills", join(REPO, tree), log], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
};

/** The ordered kit paths the reader resolves for one log on one tree, through its own countCall. */
function chosenPaths(tree, log) {
  const dir = join(REPO, tree);
  const names = skillNames(dir);
  const real = kitFiles(dir, names);
  const order = [];
  const files = { has: (k) => (order.push(k), real.has(k)), get: (k) => real.get(k) };
  const costs = emptyCosts(names);
  for (const line of readFileSync(log, "utf8").split(/\r?\n/)) {
    for (const call of callsInLine(line)) countCall(costs, files, call);
  }
  return order;
}

/** The row reference-cost.mjs should report for one skill on one route, from the route table above. */
function expected(tree, skill, step) {
  const entryBytes = step.entry * bytes(tree, `${skill}/SKILL.md`);
  const referenceBytes = step.references.reduce((t, r) => t + bytes(tree, `${skill}/references/${r}`), 0);
  const reads = step.entry + step.references.length;
  return { entryReads: step.entry, entryBytes, referenceReads: step.references.length, referenceBytes, unresolved: 0, loadWeighted: reads * bytes(tree, `${skill}/SKILL.md`) };
}

test("AC-retro-2: the route choices match the current retro skill's selection rule for kit-lesson.md", () => {
  for (const tree of TREES) {
    const skill = readFileSync(join(REPO, tree, "retro/SKILL.md"), "utf8");
    assert.match(skill, /^- \*\*A problem in this app\*\* \(its code, tests, docs, checks or setup\), `belongs: project`: open an issue here/m, `${tree}: a project finding becomes a project issue`);
    assert.match(skill, /^- \*\*A flaw in the kit itself\*\* \(a skill step that's wrong or missing, a script, a hook, a template\), `belongs: kit`/m, `${tree}: a template flaw is a kit finding`);
    assert.match(skill, /Stage it with `references\/kit-lesson\.md`/, `${tree}: Routing sends a kit finding to kit-lesson.md`);
    assert.match(skill, /\| `references\/kit-lesson\.md` \| A finding has `belongs: kit` \(Routing\)\. \|/, `${tree}: the references row agrees`);
    assert.match(skill, /Load a file only when its row fits\./, `${tree}: a reference loads only when its row fits`);

    const lesson = readFileSync(join(REPO, tree, "retro/references/kit-lesson.md"), "utf8");
    assert.match(lesson, /Read this only for a finding with `belongs: kit`/, `${tree}: kit-lesson.md is only for kit findings`);
    assert.match(lesson, /nothing goes upstream/, `${tree}: the lesson stays local, nothing is sent`);
    assert.doesNotMatch(lesson, /references\/[a-z-]+\.md/, `${tree}: kit-lesson.md sends nowhere else, so route 2 needs no further read`);
  }
});

for (const [file, route] of Object.entries(ROUTES)) {
  for (const tree of TREES) {
    test(`AC-retro-2: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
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

test("AC-retro-2: both routes carry the shared entry; only the kit route adds kit-lesson.md, the signed difference", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((f) => replay(tree, join(EXAMPLES, f)));
    const total = (r) => r.totals.entryBytes + r.totals.referenceBytes;
    const entry = bytes(tree, "retro/SKILL.md");
    const lesson = bytes(tree, "retro/references/kit-lesson.md");
    assert.equal(total(first), entry, `${tree}: a project finding costs the entry alone`);
    assert.equal(total(second), entry + lesson, `${tree}: a kit finding costs entry plus kit-lesson.md`);
    assert.equal(total(second) - total(first), lesson, `${tree}: signed difference`);
    assert.deepEqual([first.skills.retro.referenceReads, second.skills.retro.referenceReads], [0, 1]);
  }
});

test("AC-3273-1: each task selects the same ordered relative paths on both trees", () => {
  for (const [file, want] of Object.entries(PATHS)) {
    const [a, b] = TREES.map((tree) => chosenPaths(tree, join(EXAMPLES, file)));
    assert.deepEqual(a, want, `${TREES[0]} ${file}: chosen paths`);
    assert.deepEqual(b, a, `${file}: ${TREES[1]} chooses the same paths, in the same order, as ${TREES[0]}`);
  }
});

test("AC-3273-1 catches: a different reference changes the chosen paths, whatever its byte count", () => {
  const tree = TREES[0];
  const dir = tmp("onrails-lean-retro-kit-lesson-paths-");
  const swapped = readFileSync(join(EXAMPLES, "second.txt"), "utf8").replace(/references\/kit-lesson\.md$/m, "references/write-up.md");
  put(dir, "route.txt", swapped);
  const paths = chosenPaths(tree, join(dir, "route.txt"));
  assert.notDeepEqual(paths, PATHS["second.txt"], "a swapped reference must not pass as route 2, whatever its size");
  assert.deepEqual(paths, ["retro/SKILL.md", "retro/references/write-up.md"]);
});

test("AC-retro-2 catches: a kit route without the kit-lesson.md read, or with it charged as an entry, no longer matches", () => {
  const tree = TREES[0];
  const replayText = (text) => {
    const dir = tmp("onrails-lean-retro-kit-lesson-");
    put(dir, "route.txt", text);
    return replay(tree, join(dir, "route.txt"));
  };
  const original = readFileSync(join(EXAMPLES, "second.txt"), "utf8");
  const want = expected(tree, "retro", ROUTES["second.txt"].retro);
  const variants = {
    omitted: original.replace(/^\$ cat .*kit-lesson\.md\n/m, ""),
    asEntry: original.replace(/^\$ cat .*kit-lesson\.md$/m, "$ cat .agents/skills/retro/SKILL.md"),
  };
  assert.notEqual(variants.omitted, original);
  assert.notEqual(variants.asEntry, original);
  const omitted = replayText(variants.omitted).skills.retro;
  assert.notDeepEqual(omitted, want, "a kit route that skips kit-lesson.md must not pass as route 2");
  assert.equal(omitted.referenceReads, 0);
  const asEntry = replayText(variants.asEntry);
  assert.notDeepEqual(asEntry.skills.retro, want, "kit-lesson.md priced as another entry must not pass as route 2");
  assert.deepEqual([asEntry.skills.retro.entryReads, asEntry.totals.referenceBytes], [2, 0]);
});
