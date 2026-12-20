// #3200 slice 3 (M1): two saved routes through `idea`'s naming step, replayed with the existing reader
// scripts/lean/reference-cost.mjs against both skill trees. Synthetic loop logs, not measured sessions; no model call.
//
// Route explanation (the step that selects each file, current instructions on aimain), at the Recommended level:
// - first.txt, the project already has a name (picked at an auto grill's review, or recorded in docs/decisions.md).
//   1. idea/SKILL.md: the entry, /idea.
//   2. idea/references/naming.md: selected by the entry's step 5 ("Load `references/naming.md` and follow it"; "After
//      an auto grill, the name was picked at the review, so start at its step 3"). The entry's References table does
//      not list it: step 5 is the only selector. Its "Where to start" line sends a named project to step 3 and stops it
//      at "Pick the name", so the shortlist section is skipped (in the same file, so it costs no extra read).
//   3. automation/SKILL.md: selected by naming.md step 4, "Put the automation level in the first commit": docs/stack.md
//      gets "every switch as `automation`'s table sets it for that level", and that table is "## The switches" in the
//      automation entry. Its references are not required: full-kickoff.md is "Never on Recommended", full.md is only
//      on Full, and who-reads-it.md is "Not needed to read, pick or write the level".
//   The other pointers are not kit reads: docs/decisions.md and docs/profile.toml are project files,
//   templates/stack.md is a template the reader does not price, and research-path.mjs, `npx onrails signature`,
//   `gh repo create` and setup-github.mjs (slice 0 only) are commands.
// - second.txt, a new name needs choosing.
//   1. idea/SKILL.md: the same entry.
//   2. idea/references/naming.md: selected by the same step 5. "Where to start" sends an unnamed project to
//      "## Pick the name" first (ask about style, suggest 5-7 names, check them against the competitor scan), then
//      "Once a name is picked, go to step 3." The competitor scan is a project file (docs/research/competitors.md or
//      kickoff/research/competitors.md), not a kit read; the private scan's handoff applies only in private research mode.
//   3. automation/SKILL.md: selected by the same naming.md step 4, which this route reaches after the pick.
// The two routes differ in which naming.md sections apply, not in what they read: the idea entry, naming.md and the
// automation entry are the shared cost, and they are the whole cost of each route.
// Both trees hold the same `idea` and `automation` files, and the logs use paths the reader matches in either tree, so
// the data is reusable with either revision of the kit: the expected bytes come from the files on disk, not constants.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/idea-naming");
const TREES = [".agents/skills", ".claude/skills"];
const ENTRY = "idea/SKILL.md";
const NAMING = "idea/references/naming.md";
const AUTOMATION = "automation/SKILL.md";
const ROUTES = { first: [ENTRY, NAMING, AUTOMATION], second: [ENTRY, NAMING, AUTOMATION] };

/** Independent size: UTF-8 bytes of the file's text, cross-checked against the file system. */
function bytes(tree, rel) {
  const path = join(REPO, tree, rel);
  const size = Buffer.byteLength(readFileSync(path, "utf8"), "utf8");
  assert.equal(size, statSync(path).size, `${tree}/${rel} is valid UTF-8 of its stat size`);
  return size;
}

function replay(tree, log) {
  const out = spawnSync(process.execPath, [SCRIPT, "--json", "--skills", join(REPO, tree), log], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
}

/** The reader's row for `skill` on a route that reads `files`, each once. */
function expected(tree, skill, files) {
  const entryFile = `${skill}/SKILL.md`;
  const mine = files.filter((f) => f.startsWith(`${skill}/`));
  const refs = mine.filter((f) => f !== entryFile);
  const entry = bytes(tree, entryFile);
  return {
    entryReads: mine.includes(entryFile) ? 1 : 0,
    entryBytes: mine.includes(entryFile) ? entry : 0,
    referenceReads: refs.length,
    referenceBytes: refs.reduce((t, f) => t + bytes(tree, f), 0),
    unresolved: 0,
    loadWeighted: mine.length * entry,
  };
}

/** The kit files a saved log reads, in order, as "<skill>/<file>". */
function readsIn(log) {
  return readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => {
    const m = /^\$ cat \.agents\/skills\/(.+)$/.exec(line);
    assert.ok(m, `every line is a plain read of a public kit file: ${line}`);
    return m[1];
  });
}

const section = (text, heading, level = "##") => {
  const start = text.indexOf(`${level} ${heading}`);
  assert.notEqual(start, -1, `has "${heading}"`);
  const end = text.indexOf(`\n${level} `, start + level.length + 1);
  return text.slice(start, end === -1 ? undefined : end);
};

test("AC-12-3: the task-specific choices in both routes match the current source in each tree", () => {
  for (const tree of TREES) {
    const entry = readFileSync(join(REPO, tree, ENTRY), "utf8");
    const naming = readFileSync(join(REPO, tree, NAMING), "utf8");
    const automation = readFileSync(join(REPO, tree, AUTOMATION), "utf8");
    // The entry's step 5 selects naming.md for both routes; the References table does not.
    assert.match(section(entry, "Steps"), /5\. \*\*Intermission: name it and make the repo,\*\*[^\n]*Load `references\/naming\.md` and follow it\./, `${tree}: step 5 selects naming.md`);
    assert.match(section(entry, "Steps"), /After an auto grill, the name was picked at the review, so start at its step 3\./, `${tree}: a named project starts at step 3`);
    assert.doesNotMatch(section(entry, "References"), /naming\.md/, `${tree}: step 5 is the only selector`);
    // naming.md picks the starting point for each route.
    assert.match(naming, /\*\*Where to start\.\*\* Name already picked \(after an auto grill, or recorded in `docs\/decisions\.md`\)\? Start at step 3 and stop at "Pick the name"\./, `${tree}: first.txt starts at step 3 and skips the shortlist`);
    assert.match(naming, /No name yet\? Do "Pick the name" at the end first, then come back to step 3\./, `${tree}: second.txt picks the name first`);
    const pick = section(naming, "Pick the name");
    assert.match(pick, /\*\*Suggest 5–7 names\*\*/, `${tree}: second.txt suggests a shortlist`);
    assert.match(pick, /competitor scan \(`docs\/research\/competitors\.md` or `kickoff\/research\/competitors\.md`\)/, `${tree}: the competitor scan is a project file, not a kit read`);
    assert.match(pick, /Once a name is picked, go to step 3\./, `${tree}: second.txt rejoins first.txt at step 3`);
    // Both routes reach step 4, which selects automation's switch table.
    assert.match(section(naming, "The repo"), /\*\*Put the automation level in the first commit\*\*[^\n]*every switch as `automation`'s table sets it for that level/, `${tree}: step 4 selects automation's table`);
    assert.match(section(automation, "The switches"), /\| Switch \| Recommended \| Full \| Hands-on \|/, `${tree}: the table is in the automation entry`);
    // automation's references are not required for writing the level at Recommended.
    const refs = section(automation, "References");
    assert.match(refs, /`references\/full-kickoff\.md` \|[^\n]*Never on Recommended/, `${tree}: full-kickoff.md is not read below Full`);
    assert.match(refs, /`references\/full\.md` \| On Full,/, `${tree}: full.md is only on Full`);
    assert.match(refs, /`references\/who-reads-it\.md` \|[^\n]*Not needed to read, pick or write the level\./, `${tree}: who-reads-it.md is not needed`);
  }
  assert.deepEqual(readsIn(join(EXAMPLES, "first.txt")), ROUTES.first);
  assert.deepEqual(readsIn(join(EXAMPLES, "second.txt")), ROUTES.second);
});

test("AC-12-3: each saved route, replayed separately per skill tree, accounts for its entry and reference reads with zero unresolved paths", () => {
  for (const tree of TREES) {
    const shared = bytes(tree, ENTRY) + bytes(tree, NAMING) + bytes(tree, AUTOMATION);
    const rows = {};
    for (const [name, files] of Object.entries(ROUTES)) {
      const r = replay(tree, join(EXAMPLES, `${name}.txt`));
      assert.equal(r.files, 1);
      assert.deepEqual(r.skills.idea, expected(tree, "idea", files), `${tree} ${name}: idea`);
      assert.deepEqual(r.skills.automation, expected(tree, "automation", files), `${tree} ${name}: automation`);
      for (const [skill, row] of Object.entries(r.skills)) {
        if (skill !== "idea" && skill !== "automation") assert.equal(row.entryReads + row.referenceReads + row.unresolved, 0, `${tree} ${name}: ${skill} is not read`);
      }
      assert.equal(r.totals.unresolved, 0, `${tree} ${name}: zero unresolved paths`);
      assert.equal(r.totals.entryReads, 2);
      assert.equal(r.totals.referenceReads, 1);
      assert.equal(r.totals.entryBytes + r.totals.referenceBytes, shared, `${tree} ${name}: the three files are the whole cost`);
      rows[name] = r.totals;
    }
    assert.deepEqual(rows.first, rows.second, `${tree}: both routes carry the same shared cost`);
    assert.equal(rows.second.referenceBytes, bytes(tree, NAMING), `${tree}: naming.md is charged as a reference, not an entry read`);
  }
});

test("AC-12-3 catches: a route omitting naming.md, or charging its bytes as another entry read, does not match", () => {
  const dir = tmp("onrails-lean-naming-");
  const omitted = join(dir, "omitted.txt");
  put(dir, "omitted.txt", "$ cat .agents/skills/idea/SKILL.md\n$ cat .agents/skills/automation/SKILL.md\n");
  // A naming.md read logged as a second entry read: the reader dedupes it inside one call, so put it in its own call.
  const asEntry = join(dir, "as-entry.txt");
  put(dir, "as-entry.txt", "$ cat .agents/skills/idea/SKILL.md\n$ cat .agents/skills/idea/SKILL.md\n$ cat .agents/skills/automation/SKILL.md\n");
  for (const tree of TREES) {
    for (const name of Object.keys(ROUTES)) {
      const want = expected(tree, "idea", ROUTES[name]);
      const a = replay(tree, omitted).skills.idea;
      assert.notDeepEqual(a, want, `${tree} ${name}: omitting the required reference is caught`);
      assert.equal(a.referenceBytes, 0);
      const b = replay(tree, asEntry).skills.idea;
      assert.notDeepEqual(b, want, `${tree} ${name}: charging the reference as an entry read is caught`);
      assert.equal(b.entryBytes, 2 * bytes(tree, ENTRY));
    }
  }
});
