// #3199 slice 4: replays two saved research routes that record who produced a dossier, through
// scripts/lean/reference-cost.mjs (unchanged), once per skill tree. Synthetic logs only: no scenario run, no model call.
//
// Both routes: repo mode, below Full, the author resuming after step 3 with the draft and its store written and
// provenance not yet recorded, so dossier.md's intro shortcut ("Draft written and its provenance recorded?") does not
// apply and "Write the draft" step 4 does.
// Route 1, scripts/lean/examples/research-provenance/first.txt: a single role produced the report.
//   research/SKILL.md                    the skill entry
//   research/references/dossier.md       step 2, "Load `references/dossier.md` before step 3"; step 4 names provenance.md
//   research/references/provenance.md    the table row "Writing `provenance.json`"; its intro: "Recording your own role
//                                        on a new dossier? Read only "Record a role" and "In git""
// Route 2, second.txt: separate roles contributed (a helper searched for the author; the author starts the fact-checker
// and writes the index row).
//   research/SKILL.md                    the skill entry
//   research/references/dossier.md       step 4 records every role; step 5, "Its role goes in provenance too"
//   research/references/provenance.md    the table row "starting a helper or fact-checker"; its intro adds "Requested and
//                                        run" and "In the index", both in the same file
// Neither route opens provenance.schema.json: the table loads it when "You need the exact shape", and provenance.md's
// two examples already hold every field the schema requires (checked below). The fact-checker's own session is not
// counted: it starts after the route ends.
// Shared cost: the entry, dossier.md and provenance.md, read once on each route. That is the whole cost of each: the
// routes differ in which provenance.md sections apply, not in which files they read.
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
  "first.txt": { research: { entry: 1, references: ["dossier.md", "provenance.md"] } },
  "second.txt": { research: { entry: 1, references: ["dossier.md", "provenance.md"] } },
};
const SHARED = ["research/SKILL.md", "research/references/dossier.md", "research/references/provenance.md"];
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

test("AC-12-4: the route choices match the current research skill, dossier.md and provenance.md", () => {
  for (const tree of TREES) {
    const read = (rel) => readFileSync(join(REPO, tree, "research", rel), "utf8");
    const skill = read("SKILL.md");
    assert.match(skill, /Load `references\/dossier\.md` before step 3/, `${tree}: step 2 loads dossier.md`);
    assert.match(skill, /\| `references\/provenance\.md` \| Writing `provenance\.json`, starting a helper or fact-checker, or backfilling an old dossier\. \|/, `${tree}: one row covers both routes`);
    assert.match(skill, /\| `references\/provenance\.schema\.json` \| You need the exact shape of `provenance\.json`\. \|/, `${tree}: the schema loads only for the exact shape`);

    const dossier = read("references/dossier.md");
    assert.match(dossier, /Draft written and its provenance recorded\? Read only this intro and "Check and land it"\./, `${tree}: the shortcut needs provenance already recorded`);
    assert.match(dossier, /^4\. \*\*Record provenance\.\*\*[^\n]*for every role \(`provenance\.md`\)\./m, `${tree}: step 4 names provenance.md`);
    assert.match(dossier, /^5\. \*\*Fact-check before anyone acts on it\.\*\*[^\n]*Its role goes in provenance too/m, `${tree}: step 5 adds the fact-checker's role`);

    const prov = read("references/provenance.md");
    assert.match(prov, /Recording your own role on a new dossier\? Read only "Record a role" and "In git"\./, `${tree}: the single-role route`);
    assert.match(prov, /Starting a helper or fact-checker, or writing the index row\? Read "Requested and run" and "In the index" too\./, `${tree}: the separate-roles route`);
    for (const name of ["Record a role", "In git", "Requested and run", "In the index"]) {
      assert.match(prov, new RegExp(`^## ${name}$`, "m"), `${tree}: "${name}" is in provenance.md`);
    }
    // The schema is not a required read: every field it requires, and every optional role field route 2 writes,
    // appears in provenance.md's own examples.
    const schema = JSON.parse(read("references/provenance.schema.json"));
    const keys = exampleKeys(prov);
    const role = schema.$defs.role;
    for (const field of [...schema.required, ...role.required, ...role.properties.requested.required, "requested", "disposition", "notes"]) {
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
    test(`AC-12-4: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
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

test("AC-12-4: both routes carry the same shared cost, and it is the whole cost of each", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((f) => replay(tree, join(EXAMPLES, f)));
    const shared = SHARED.reduce((t, rel) => t + bytes(tree, rel), 0);
    for (const r of [first, second]) assert.equal(r.totals.entryBytes + r.totals.referenceBytes, shared, `${tree}: shared cost`);
    assert.deepEqual(first.skills.research, second.skills.research, `${tree}: the routes read the same files`);
    assert.equal(first.skills.research.referenceReads, 2);
  }
});

test("AC-12-4 catches: a route without the provenance.md read, or with it charged as an entry, no longer matches", () => {
  const tree = TREES[0];
  const replayText = (text) => {
    const dir = tmp("onrails-lean-provenance-");
    put(dir, "route.txt", text);
    return replay(tree, join(dir, "route.txt"));
  };
  for (const file of Object.keys(ROUTES)) {
    const original = readFileSync(join(EXAMPLES, file), "utf8");
    const want = expected(tree, "research", ROUTES[file].research);
    const variants = {
      omitted: original.replace(/^\$ cat .*provenance\.md\n/m, ""),
      asEntry: original.replace(/^\$ cat .*provenance\.md$/m, "$ cat .agents/skills/research/SKILL.md"),
    };
    assert.notEqual(variants.omitted, original);
    assert.notEqual(variants.asEntry, original);
    const omitted = replayText(variants.omitted).skills.research;
    assert.notDeepEqual(omitted, want, `${file}: a route that skips provenance.md must not pass`);
    assert.equal(omitted.referenceBytes, bytes(tree, "research/references/dossier.md"));
    const asEntry = replayText(variants.asEntry).skills.research;
    assert.notDeepEqual(asEntry, want, `${file}: provenance.md priced as another entry must not pass`);
    assert.deepEqual([asEntry.entryReads, asEntry.referenceBytes], [2, bytes(tree, "research/references/dossier.md")]);
  }
});
