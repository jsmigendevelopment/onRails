// #3105 slice 4: replays two saved build routes that end at the evidence for a fix, through
// scripts/lean/reference-cost.mjs (unchanged), once per skill tree. Synthetic logs only: no scenario run, no model call.
//
// Route 1, scripts/lean/examples/build-show-it/first.txt: the change affects a screen, built in the loop in a cloud session.
//   build/SKILL.md                    the skill entry
//   build/references/app-rules.md     "App rules" (step 7): a screen is application code in scope
//   build/references/show-it.md       step 11, "Show it": the change is visible; in the loop or a cloud session the
//                                     "Screenshot route" section of the same file, so no further file is opened
// Route 2, second.txt: the change is confined to a local command (the app's seed command), built the same way.
//   build/SKILL.md                    the skill entry
//   build/references/app-rules.md     "App rules": the command writes the database, application code in scope
//   (step 11 skipped: "A change only the command line or a script sees skips this step and that file")
// Shared cost: build/SKILL.md and build/references/app-rules.md, read once on each route. The routes differ by exactly
// show-it.md. Both issues carry manual checks only, so step 5 opens no testing reference, and both routes stop before
// step 12: the pull-request reference is a later step and is left out of both.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/build-show-it");
const TREES = [".agents/skills", ".claude/skills"];
const ROUTES = {
  "first.txt": { build: { entry: 1, references: ["app-rules.md", "show-it.md"] } },
  "second.txt": { build: { entry: 1, references: ["app-rules.md"] } },
};
const SHARED = ["build/SKILL.md", "build/references/app-rules.md"];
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

test("AC-12-4: the route choices match the current build skill and show-it reference", () => {
  for (const tree of TREES) {
    const skill = readFileSync(join(REPO, tree, "build/SKILL.md"), "utf8");
    const ref = readFileSync(join(REPO, tree, "build/references/show-it.md"), "utf8");
    const step = (n) => skill.split("\n").find((l) => l.startsWith(`${n}. `)) ?? "";
    assert.match(step(11), /Did the step change what the person sees \(a page, screen or view\)\? Then read \[`references\/show-it\.md`\]/, `${tree}: step 11 picks show-it.md for a screen`);
    assert.match(step(11), /A change only the command line or a script sees skips this step and that file\./, `${tree}: step 11 skips it for a command-line change`);
    assert.match(skill, /\| `references\/show-it\.md` \| Step 11, and the change is visible: a page, screen or view\. Never for a command-line-only change\. \|/, `${tree}: the references row agrees`);
    assert.match(skill, /\*\*Application code in scope\*\* \(a route, screen, component, server code, the API, the database,[^)]*\)[^?]*\? Read \[`references\/app-rules\.md`\]/, `${tree}: App rules picks app-rules.md for a screen and for the database`);
    assert.match(ref, /^Build step 11 sends you here for a visible change: a page, screen or view the person sees\. A change only the command line or a script sees skips this file\.$/m, `${tree}: show-it.md repeats the skip`);
    assert.match(ref, /In a cloud session, in the loop, briefed by the live thread, or the port is taken: read "Screenshot route" at the end too\./, `${tree}: the loop route stays in show-it.md`);
    assert.match(ref, /^## Screenshot route$/m, `${tree}: show-it.md holds the screenshot route`);
  }
});

for (const [file, route] of Object.entries(ROUTES)) {
  for (const tree of TREES) {
    test(`AC-12-4: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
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

test("AC-12-4: both routes carry the shared build entry and app rules; only the screen route adds show-it.md", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((f) => replay(tree, join(EXAMPLES, f)));
    const shared = SHARED.reduce((t, rel) => t + bytes(tree, rel), 0);
    assert.equal(second.totals.entryBytes + second.totals.referenceBytes, shared);
    assert.equal(first.totals.entryBytes + first.totals.referenceBytes - shared, bytes(tree, "build/references/show-it.md"));
    assert.deepEqual([first.skills.build.referenceReads, second.skills.build.referenceReads], [2, 1]);
  }
});

test("AC-12-4 catches: a screen route without the show-it read, or with it charged as an entry, no longer matches", () => {
  const tree = TREES[0];
  const replayText = (text) => {
    const dir = tmp("onrails-lean-show-it-");
    put(dir, "route.txt", text);
    return replay(tree, join(dir, "route.txt"));
  };
  const original = readFileSync(join(EXAMPLES, "first.txt"), "utf8");
  const want = expected(tree, "build", ROUTES["first.txt"].build);
  const variants = {
    omitted: original.replace(/^\$ cat .*show-it\.md\n/m, ""),
    asEntry: original.replace(/^\$ cat .*show-it\.md$/m, "$ cat .agents/skills/build/SKILL.md"),
  };
  assert.notEqual(variants.omitted, original);
  assert.notEqual(variants.asEntry, original);
  const omitted = replayText(variants.omitted).skills.build;
  assert.notDeepEqual(omitted, want, "a screen route that skips show-it.md must not pass as route 1");
  assert.equal(omitted.referenceReads, 1);
  const asEntry = replayText(variants.asEntry);
  assert.notDeepEqual(asEntry.skills.build, want, "show-it.md priced as another entry must not pass as route 1");
  assert.deepEqual([asEntry.skills.build.entryReads, asEntry.totals.referenceBytes], [2, bytes(tree, "build/references/app-rules.md")]);
});
