// #3203 slice 2 (M1): replays two saved research routes through scripts/lean/reference-cost.mjs (unchanged), once per
// skill tree, so the extra reading a local measurement adds is priced on its own. Synthetic logs only: no scenario run,
// no model call.
//
// Route 1, scripts/lean/examples/research-measurements/first.txt: a source comparison based on published figures.
//   research/SKILL.md                          the skill entry; a step 2 worker ("Step 2 is you"), and "Load
//                                              `references/dossier.md` before step 3"
//   research/references/dossier.md             step 3 writes the dossier "with its store in docs/research/<topic>/
//                                              (`desk-research.md`)"; it never names measurements.md
//   research/references/desk-research.md       the row "Writing a dossier's store (hypotheses, coverage, sources,
//                                              claims)". Published figures are `read-in-source` or `vendor-claim`; only
//                                              a `measured` claim "Needs a run (see `measurements.md`)": not opened
//   The route stops after desk research step 1 (brief and hypotheses), before SKILL.md step 4's provenance.
// Route 2, second.txt: the same comparison, but it needs a local timing run.
//   the same three reads, then
//   research/references/measurements.md        the row "The dossier rests on numbers you measure yourself";
//                                              "Collecting new numbers? Read "Collect a run" too", in the same file
//   The route stops after "Collect a run" step 1 (the manifest, committed before the first run). That step gives the
//   manifest shape and the `"stores": ["measurements"]` value inline, so it names no further kit file.
// Shared cost: the entry, dossier.md and desk-research.md, read once on each route. Route 2 adds measurements.md alone,
// charged as a reference.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/research-measurements");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "research/SKILL.md";
const DOSSIER = "research/references/dossier.md";
const DESK = "research/references/desk-research.md";
const MEASUREMENTS = "research/references/measurements.md";
const ROUTES = {
  "first.txt": { research: { entry: 1, references: ["dossier.md", "desk-research.md"] } },
  "second.txt": { research: { entry: 1, references: ["dossier.md", "desk-research.md", "measurements.md"] } },
};
const ZERO = { entryReads: 0, entryBytes: 0, referenceReads: 0, referenceBytes: 0, unresolved: 0, loadWeighted: 0 };
// Every research file the reader can price, so a step that names one of them is caught.
const KIT_FILE = /references\/|\b(?:dossier|competitor-scan|desk-research|provenance|measurements|capture|library|cto-dispatch)\.md\b|\.schema\.json\b/;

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

/** One "## <heading>" section of a markdown file, up to the next "## ". */
const section = (text, heading) => {
  const start = text.indexOf(`## ${heading}`);
  assert.notEqual(start, -1, `has "${heading}"`);
  const end = text.indexOf("\n## ", start + 3);
  return text.slice(start, end === -1 ? undefined : end);
};

test("AC-12-2: the route choices match the current research skill and its dossier, desk-research and measurements references", () => {
  for (const tree of TREES) {
    const skill = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const dossier = readFileSync(join(REPO, tree, DOSSIER), "utf8");
    const desk = readFileSync(join(REPO, tree, DESK), "utf8");
    const ref = readFileSync(join(REPO, tree, MEASUREMENTS), "utf8");
    // Both routes: a step 2 worker for one question, which loads dossier.md before step 3.
    assert.match(skill, /Start at step 2 only if your brief names exactly one question and says step 1 ran and found no `current` dossier/, `${tree}: a briefed worker starts at step 2`);
    assert.match(skill, /Briefed as that thread\? Step 2 is you\./, `${tree}: the worker runs step 2 itself`);
    assert.match(skill, /Load `references\/dossier\.md` before step 3/, `${tree}: dossier.md loads before step 3`);
    // Both routes: dossier.md step 3 sends the store to desk-research.md and never to measurements.md.
    assert.match(dossier, /with its store in `docs\/research\/<topic>\/` \(`desk-research\.md`\)/, `${tree}: step 3 names the desk store`);
    assert.doesNotMatch(dossier, /measurements/, `${tree}: dossier.md never sends a route to measurements.md`);
    assert.match(skill, /\| `references\/desk-research\.md` \| Writing a dossier's store \(hypotheses, coverage, sources, claims\)/, `${tree}: the references row loads desk-research.md`);
    // Route 1 stops after desk research step 1; only a measured claim points on to measurements.md.
    assert.match(desk, /^1\. \*\*Write and commit the brief and hypotheses\*\* before the first search\./m, `${tree}: desk research step 1`);
    assert.doesNotMatch(desk.split("\n").find((l) => l.startsWith("1. **Write and commit")), KIT_FILE, `${tree}: desk step 1 names no kit file`);
    const sends = desk.split("\n").filter((l) => /measurements\.md/.test(l));
    assert.equal(sends.length, 1, `${tree}: desk-research.md names measurements.md once`);
    assert.match(sends[0], /^\| `measured` \| You ran it and saw the number\. Needs a run \(see `measurements\.md`\)/, `${tree}: only a measured claim needs measurements.md`);
    assert.match(desk, /\| `read-in-source` \|/, `${tree}: published figures have their own label`);
    assert.match(desk, /\| `vendor-claim` \|/, `${tree}: vendor figures have their own label`);
    // Route 2: the references row and the opening line select measurements.md and its "Collect a run" section.
    assert.match(skill, /\| `references\/measurements\.md` \| The dossier rests on numbers you measure yourself\. \|/, `${tree}: the references row loads measurements.md`);
    assert.match(ref, /Collecting new numbers\? Read "Collect a run" too\./, `${tree}: a new timing run reads "Collect a run"`);
    // Route 2 stops after "Collect a run" step 1, which gives everything it needs inline.
    const collect = section(ref, "Collect a run");
    const upToStep1 = collect.slice(0, collect.indexOf("\n2. "));
    assert.match(upToStep1, /"stores": \["measurements"\]` in `provenance\.json` \(add `"desk"` when the dossier also reads sources\)/, `${tree}: the stores value is given inline`);
    assert.match(upToStep1, /^1\. \*\*Write and commit the manifest before the first run\*\*/m, `${tree}: step 1 is the manifest`);
    assert.match(upToStep1, /"run": "<run-id>"/, `${tree}: the manifest shape is given inline`);
    assert.doesNotMatch(upToStep1, KIT_FILE, `${tree}: "Collect a run" through step 1 names no further kit file`);
  }
  assert.deepEqual(readsIn("first.txt"), [ENTRY, DOSSIER, DESK]);
  assert.deepEqual(readsIn("second.txt"), [ENTRY, DOSSIER, DESK, MEASUREMENTS]);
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
      assert.deepEqual(r.totals, expected(tree, "research", route.research), `${tree} ${file}: only research is read`);
    });
  }
}

test("AC-12-2: both routes carry the shared reads; only the local run adds measurements.md, as a reference", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((f) => replay(tree, join(EXAMPLES, f)).totals);
    const total = (t) => t.entryBytes + t.referenceBytes;
    const shared = bytes(tree, ENTRY) + bytes(tree, DOSSIER) + bytes(tree, DESK);
    assert.equal(total(first), shared, `${tree}: the published-figures route costs the shared reads alone`);
    assert.equal(total(second) - total(first), bytes(tree, MEASUREMENTS), `${tree}: the local run adds exactly measurements.md`);
    assert.deepEqual([first.entryBytes, second.entryBytes], [bytes(tree, ENTRY), bytes(tree, ENTRY)], `${tree}: one entry read each`);
    assert.equal(second.referenceBytes - first.referenceBytes, bytes(tree, MEASUREMENTS), `${tree}: measurements.md is billed as a reference`);
    assert.equal(second.referenceReads, first.referenceReads + 1, `${tree}: one extra reference read`);
  }
});

test("AC-12-2 catches: a local-run route without the measurements.md read, or with it charged as an entry, no longer matches", () => {
  const dir = tmp("onrails-lean-measurements-");
  const original = readFileSync(join(EXAMPLES, "second.txt"), "utf8");
  const variants = {
    omitted: original.replace(/^\$ cat .*measurements\.md\n/m, ""),
    asEntry: original.replace(/^\$ cat .*measurements\.md$/m, "$ cat .agents/skills/research/SKILL.md"),
  };
  for (const [name, text] of Object.entries(variants)) {
    assert.notEqual(text, original, `${name} changes the log`);
    put(dir, `${name}.txt`, text);
  }
  for (const tree of TREES) {
    const want = expected(tree, "research", ROUTES["second.txt"].research);
    const sharedRefs = bytes(tree, DOSSIER) + bytes(tree, DESK);
    const omitted = replay(tree, join(dir, "omitted.txt")).skills.research;
    assert.notDeepEqual(omitted, want, `${tree}: a local run that skips measurements.md must not pass as route 2`);
    assert.equal(omitted.referenceBytes, sharedRefs);
    const asEntry = replay(tree, join(dir, "asEntry.txt")).skills.research;
    assert.notDeepEqual(asEntry, want, `${tree}: measurements.md priced as another entry must not pass as route 2`);
    assert.deepEqual([asEntry.entryReads, asEntry.entryBytes, asEntry.referenceBytes], [2, 2 * bytes(tree, ENTRY), sharedRefs]);
  }
});
