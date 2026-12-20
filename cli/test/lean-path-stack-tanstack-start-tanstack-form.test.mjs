// #3201 slice 5: replays two saved stack-tanstack-start routes that end at a note view, one that accepts edits with
// validation and one that is read only, through scripts/lean/reference-cost.mjs (unchanged), once per skill tree.
// Synthetic logs only: no scenario run, no model call.
//
// Route 1, scripts/lean/examples/stack-tanstack-start-tanstack-form/first.txt: the view accepts edits with validation.
//   stack-tanstack-start/SKILL.md                         the skill entry
//   stack-tanstack-start/references/routes-data.md        "Route, query or server data work?": saving the edit adds a
//                                                         write (a module's hooks/ and its server function)
//   stack-tanstack-start/references/tanstack/form.md      the References row for tanstack/<name>.md: the issue's
//                                                         Recipes: line names form; routes-data.md also says note
//                                                         forms follow tanstack/form.md (the same file, one read)
// Route 2, second.txt: the same view is read only, shown from the data the route already loads.
//   stack-tanstack-start/SKILL.md                         the skill entry
//   (routes-data.md skipped: no route, search param, loader, query or write is added or edited, and "Other changes
//   (copy, styles, a static component) skip it"; no Recipes: line, so no recipe file)
// Shared cost: stack-tanstack-start/SKILL.md, read once on each route. The routes differ by routes-data.md and
// form.md. Neither route picks or adds a recipe, so tanstack/README.md is left out of both.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/stack-tanstack-start-tanstack-form");
const TREES = [".agents/skills", ".claude/skills"];
const SKILL = "stack-tanstack-start";
const ROUTES = {
  "first.txt": { [SKILL]: { entry: 1, references: ["routes-data.md", "tanstack/form.md"] } },
  "second.txt": { [SKILL]: { entry: 1, references: [] } },
};
const SHARED = [`${SKILL}/SKILL.md`];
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

test("AC-12-5: the route choices match the current stack skill, routes-data and form references", () => {
  for (const tree of TREES) {
    const skill = readFileSync(join(REPO, tree, SKILL, "SKILL.md"), "utf8");
    const routes = readFileSync(join(REPO, tree, SKILL, "references/routes-data.md"), "utf8");
    const form = readFileSync(join(REPO, tree, SKILL, "references/tanstack/form.md"), "utf8");
    const readme = readFileSync(join(REPO, tree, SKILL, "references/tanstack/README.md"), "utf8");
    assert.match(skill, /\*\*Route, query or server data work\?\*\* Load `references\/routes-data\.md` first when the change adds or edits [^\n]*?a query or a write \(a module's `hooks\/`, its server functions\)\./, `${tree}: a write sends the edit route to routes-data.md`);
    assert.match(skill, /Other changes \(copy, styles, a static component\) skip it\./, `${tree}: the read-only route skips routes-data.md`);
    assert.match(skill, /^\| `references\/tanstack\/<name>\.md` \| An issue's `Recipes:` line names it\./m, `${tree}: a recipe loads only when the Recipes: line names it`);
    assert.match(skill, /^\| `references\/tanstack\/README\.md` \| Picking a recipe, or adding a new default library\. \|$/m, `${tree}: README.md is only for picking or adding a recipe`);
    assert.match(routes, /note forms follow `tanstack\/form\.md`/, `${tree}: routes-data.md points note forms at form.md`);
    assert.match(form, /^Load with an issue whose `Recipes:` line says `form`\./m, `${tree}: form.md repeats its trigger`);
    assert.match(form, /`useForm` \(`defaultValues`, `validators`/, `${tree}: form.md covers validated edits`);
    assert.match(readme, /\*\*Load one\*\* only when an issue's `Recipes:` line names it/, `${tree}: README.md agrees`);
  }
});

for (const [file, route] of Object.entries(ROUTES)) {
  for (const tree of TREES) {
    test(`AC-12-5: ${file} replayed against ${tree} accounts for its entry and reference reads with zero unresolved`, () => {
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

test("AC-12-5: both routes carry the shared stack entry; only the edit route adds routes-data.md and form.md", () => {
  for (const tree of TREES) {
    const [first, second] = ["first.txt", "second.txt"].map((f) => replay(tree, join(EXAMPLES, f)));
    const shared = SHARED.reduce((t, rel) => t + bytes(tree, rel), 0);
    assert.equal(second.totals.entryBytes + second.totals.referenceBytes, shared);
    const extra = bytes(tree, `${SKILL}/references/routes-data.md`) + bytes(tree, `${SKILL}/references/tanstack/form.md`);
    assert.equal(first.totals.entryBytes + first.totals.referenceBytes - shared, extra);
    assert.deepEqual([first.skills[SKILL].referenceReads, second.skills[SKILL].referenceReads], [2, 0]);
  }
});

test("AC-12-5 catches: an edit route without the form read, or with it charged as an entry, no longer matches", () => {
  const tree = TREES[0];
  const replayText = (text) => {
    const dir = tmp("onrails-lean-form-");
    put(dir, "route.txt", text);
    return replay(tree, join(dir, "route.txt"));
  };
  const original = readFileSync(join(EXAMPLES, "first.txt"), "utf8");
  const want = expected(tree, SKILL, ROUTES["first.txt"][SKILL]);
  const variants = {
    omitted: original.replace(/^\$ cat .*tanstack\/form\.md\n/m, ""),
    asEntry: original.replace(/^\$ cat .*tanstack\/form\.md$/m, `$ cat .agents/skills/${SKILL}/SKILL.md`),
  };
  assert.notEqual(variants.omitted, original);
  assert.notEqual(variants.asEntry, original);
  const omitted = replayText(variants.omitted).skills[SKILL];
  assert.notDeepEqual(omitted, want, "an edit route that skips form.md must not pass as route 1");
  assert.equal(omitted.referenceReads, 1);
  const asEntry = replayText(variants.asEntry);
  assert.notDeepEqual(asEntry.skills[SKILL], want, "form.md priced as another entry must not pass as route 1");
  assert.deepEqual([asEntry.skills[SKILL].entryReads, asEntry.totals.referenceBytes], [2, bytes(tree, `${SKILL}/references/routes-data.md`)]);
});
