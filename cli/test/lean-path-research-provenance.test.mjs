// #3203 slice 3: replays two saved research routes, reading a completed dossier and recording who checked a new one,
// through scripts/lean/reference-cost.mjs (unchanged), once per skill tree. Synthetic logs only: no example task is
// run, no model call.
//
// Route 1, scripts/lean/examples/research-provenance/first.txt: reading a completed dossier.
//   prompt: "what did the research on our auth provider conclude?"
//   research/SKILL.md                    the skill entry. Step 1's lookup is a hit: "Reuse each current dossier and
//                                        finish that question here". No step 2 worker starts, so "Load
//                                        `references/dossier.md` before step 3" never applies, and nothing is
//                                        written, so the provenance.md row ("Writing `provenance.json`, starting a
//                                        helper or fact-checker, or backfilling an old dossier") does not fit. The
//                                        dossier and its provenance.json are project files, not kit files.
// Route 2, second.txt: recording who checked a new dossier (repo mode, below Full; the author resumes after step 4
// with the draft and its own role recorded, and starts the fact-checker).
//   prompt: "the draft is written; start the fact-check and record who checked it"
//   research/SKILL.md                    the skill entry
//   research/references/dossier.md       step 2, "Load `references/dossier.md` before step 3"; its intro shortcut
//                                        ("Draft written and its provenance recorded?") leads to step 5, "Its role
//                                        goes in provenance too"
//   research/references/provenance.md    the table row "starting a helper or fact-checker"; its intro: "Read
//                                        "Requested and run" and "In the index" too", both in the same file
// Route 2 does not open provenance.schema.json: the table loads it when "You need the exact shape", and provenance.md's
// fact-check example already holds every role field the schema requires (checked below). The fact-checker's own
// session is not counted: it starts after the route ends.
// Shared cost: the entry, read once on each route. Only route 2 adds dossier.md and provenance.md, billed as references.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/research-provenance");
const TREES = [".agents/skills", ".claude/skills"];
const ROUTES = {
  "first.txt": { research: { entry: 1, references: [] } },
  "second.txt": { research: { entry: 1, references: ["dossier.md", "provenance.md"] } },
};
const SHARED = ["research/SKILL.md"];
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

/** The kit files a saved log reads, in order, as "<skill>/<file>". Prose lines name no kit path. */
const readsIn = (text) => text.split("\n").filter((l) => l.startsWith("$ ")).map((l) => {
  const m = /^\$ cat \.agents\/skills\/(.+)$/.exec(l);
  assert.ok(m, `every command is a plain read of a public kit file: ${l}`);
  return m[1];
});

/** The JSON object keys inside every ```json block of a markdown text. */
const exampleKeys = (text) => new Set([...text.matchAll(/```json\n([\s\S]*?)```/g)].flatMap((m) => [...m[1].matchAll(/"([\w-]+)":/g)].map((k) => k[1])));

test("AC-12-3: the route choices match the current research skill, dossier.md and provenance.md", () => {
  for (const tree of TREES) {
    const read = (rel) => readFileSync(join(REPO, tree, "research", rel), "utf8");
    const skill = read("SKILL.md");
    // Route 1: a lookup hit finishes the question at step 1, before step 2 loads dossier.md.
    assert.match(skill, /Reuse each `current` dossier and finish that question here\./, `${tree}: a hit is reused at step 1`);
    assert.match(skill, /Only questions without a `current` dossier go to step 2\./, `${tree}: a reused dossier never reaches step 2`);
    assert.match(skill, /Load `references\/dossier\.md` before step 3/, `${tree}: step 2 loads dossier.md`);
    assert.match(skill, /\| `references\/provenance\.md` \| Writing `provenance\.json`, starting a helper or fact-checker, or backfilling an old dossier\. \|/, `${tree}: the provenance row is for writing, not reading`);
    assert.match(skill, /\| `references\/provenance\.schema\.json` \| You need the exact shape of `provenance\.json`\. \|/, `${tree}: the schema loads only for the exact shape`);

    const dossier = read("references/dossier.md");
    assert.match(dossier, /A reused `current` dossier skips this file\./, `${tree}: route 1 skips dossier.md`);
    assert.match(dossier, /Draft written and its provenance recorded\? Read only this intro and "Check and land it"\./, `${tree}: route 2 takes the shortcut`);
    assert.match(dossier, /^5\. \*\*Fact-check before anyone acts on it\.\*\*[^\n]*Its role goes in provenance too/m, `${tree}: step 5 records the fact-checker's role`);

    const prov = read("references/provenance.md");
    assert.match(prov, /Starting a helper or fact-checker, or writing the index row\? Read "Requested and run" and "In the index" too\./, `${tree}: the fact-checker route`);
    for (const name of ["Requested and run", "In the index"]) {
      assert.match(prov, new RegExp(`^## ${name}$`, "m"), `${tree}: "${name}" is in provenance.md`);
    }
    // The schema is not a required read: every role field it requires, and the requested fields route 2 writes,
    // appear in provenance.md's own examples.
    const schema = JSON.parse(read("references/provenance.schema.json"));
    const keys = exampleKeys(prov);
    const role = schema.$defs.role;
    for (const field of [...role.required, ...role.properties.requested.required, "requested", "disposition", "notes"]) {
      assert.ok(keys.has(field), `${tree}: provenance.md's examples show "${field}"`);
    }
  }
  for (const [file, route] of Object.entries(ROUTES)) {
    const want = ["research/SKILL.md", ...route.research.references.map((r) => `research/references/${r}`)];
    assert.deepEqual(readsIn(readFileSync(join(EXAMPLES, file), "utf8")), want, `${file} reads its route, in order`);
  }
});

for (const [file, route] of Object.entries(ROUTES)) {
  for (const tree of TREES) {
    test(`AC-12-3: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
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

test("AC-12-3: both routes carry the shared entry; only recording the fact-check adds dossier.md and provenance.md", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((f) => replay(tree, join(EXAMPLES, f)));
    const shared = SHARED.reduce((t, rel) => t + bytes(tree, rel), 0);
    assert.equal(first.totals.entryBytes, shared, `${tree}: route 1 entry`);
    assert.equal(second.totals.entryBytes, shared, `${tree}: route 2 entry`);
    assert.equal(first.totals.referenceBytes, 0, `${tree}: route 1 opens no reference`);
    const extra = bytes(tree, "research/references/dossier.md") + bytes(tree, "research/references/provenance.md");
    assert.equal(second.totals.referenceBytes, extra, `${tree}: route 2 adds exactly dossier.md and provenance.md`);
    assert.equal(second.totals.referenceReads, 2);
  }
});

test("AC-12-3 catches: a route without the provenance.md read, or with it charged as an entry, no longer matches", () => {
  const tree = TREES[0];
  const replayText = (text) => {
    const dir = tmp("onrails-lean-provenance-");
    put(dir, "route.txt", text);
    return replay(tree, join(dir, "route.txt"));
  };
  const original = readFileSync(join(EXAMPLES, "second.txt"), "utf8");
  const want = expected(tree, "research", ROUTES["second.txt"].research);
  const variants = {
    omitted: original.replace(/^\$ cat .*provenance\.md\n/m, ""),
    asEntry: original.replace(/^\$ cat .*provenance\.md$/m, "$ cat .agents/skills/research/SKILL.md"),
  };
  assert.notEqual(variants.omitted, original);
  assert.notEqual(variants.asEntry, original);
  const omitted = replayText(variants.omitted).skills.research;
  assert.notDeepEqual(omitted, want, "a fact-check route that skips provenance.md must not pass");
  assert.equal(omitted.referenceBytes, bytes(tree, "research/references/dossier.md"));
  const asEntry = replayText(variants.asEntry).skills.research;
  assert.notDeepEqual(asEntry, want, "provenance.md priced as another entry must not pass");
  assert.deepEqual([asEntry.entryReads, asEntry.referenceBytes], [2, bytes(tree, "research/references/dossier.md")]);
  // Route 1 must not quietly gain the provenance read: a reused dossier is read, not written.
  const first = readFileSync(join(EXAMPLES, "first.txt"), "utf8");
  const padded = first.replace(/^(\$ cat .*SKILL\.md)$/m, "$1\n$ cat .agents/skills/research/references/provenance.md");
  assert.notDeepEqual(replayText(padded).skills.research, expected(tree, "research", ROUTES["first.txt"].research), "route 1 billed for provenance.md must not pass");
});
