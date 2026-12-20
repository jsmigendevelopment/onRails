// #3272 slice 4 (M1): creating an issue on GitHub against recording it locally, two saved issue-writer routes through
// issues/references/local-issues.md, replayed with the existing reference-cost.mjs reader against each skill tree.
// Synthetic plain loop logs only: no issue is created or written and no model is called.
//
// Both routes start at the real skill entry, a writer turning one step of the plan into one issue, and follow the
// current instructions up to the point where the two cases part:
//   issues/SKILL.md                  the skill entry. Its "No GitHub yet?" section is where the cases part.
// first.txt, a GitHub remote: "No GitHub yet?" does not apply, so the issue is created on GitHub with scripts and gh
//   and the route selects no further skill file.
// second.txt, no GitHub remote: "No GitHub remote? Issues are files: load `references/local-issues.md` first.", which
//   adds one read:
//   issues/references/local-issues.md  the file name and Status: line, given inline, so it selects no further file.
//   Its item 4 names coordinate's local-mode.md as the reader of the file: who reads it, not a read for the writer.
// Not in either route, the same in both: references/sizing.md (the complexity and size are given and the check
// passes), references/recipes.md (no default library) and references/consistency.md (the writer is not the fresh
// checker). .github/ISSUE_TEMPLATE/slice.md, docs/pyramid.md and the scripts are outside the reader's inventory (it
// prices only SKILL.md and references/**), so they would add no priced read.
// The entry read is shared by both routes; the test prints that shared cost beside each route's own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { put, safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(REPO, "scripts/lean/reference-cost.mjs");
const EXAMPLES = join(REPO, "scripts/lean/examples/issues-local-issues");
const TREES = [".agents/skills", ".claude/skills"];
const TRACED = "issues/references/local-issues.md";

const SHARED = [["issues/SKILL.md", "skill entry"]];
const ROUTES = {
  "first.txt": SHARED,
  "second.txt": [...SHARED, [TRACED, "No GitHub yet?, load it first"]],
};

// The source lines that select each file: the task-specific choice is checked against the kit text, not assumed.
const SOURCE = {
  "issues/SKILL.md": [
    "## No GitHub yet?",
    "No GitHub remote? Issues are files: load `references/local-issues.md` first.",
    "| `references/local-issues.md` | No GitHub remote: issues are files. |",
    "| `references/sizing.md` | Step 6: scoring an issue's complexity, or correcting a Size line the check refused. |",
    "| `references/recipes.md` | Step 12: the work needs one of the kit's default libraries. |",
    "| `references/consistency.md` | Step 13: you are the fresh checker. |",
  ],
  [TRACED]: [
    "Load this when the project has no GitHub remote, so issues are files.",
    "`docs/issues/NNN-short-title.md`",
    "Status: ready",
    "`coordinate`'s local mode reads that file and its `Status:` line",
  ],
};

const SKILL_PATH = /skills\/([A-Za-z0-9_-]+\/[A-Za-z0-9_./-]+)/;
/** The files a saved route reads, in order, as "<skill>/<file>": its `$ ` command lines; prose lines read nothing. */
const routeFiles = (text) => text.split(/\r?\n/).filter((l) => l.startsWith("$ ")).map((line) => SKILL_PATH.exec(line)?.[1]);

const replay = (tree, ...logs) => {
  const out = spawnSync(process.execPath, [SCRIPT, "--json", "--skills", join(REPO, tree), ...logs], { encoding: "utf8", env: safeEnv() });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(out.stdout);
};

/** What the reader must report for `files`, priced from independent `statSync` sizes in `tree`. */
function expected(tree, files) {
  const skills = {};
  for (const f of files) {
    const [skill] = f.split("/");
    const row = (skills[skill] ??= { entryReads: 0, entryBytes: 0, referenceReads: 0, referenceBytes: 0, unresolved: 0 });
    const size = statSync(join(REPO, tree, f)).size;
    if (f.endsWith("/SKILL.md")) { row.entryReads += 1; row.entryBytes += size; } else { row.referenceReads += 1; row.referenceBytes += size; }
  }
  return skills;
}

/** Problems between a replay and the expected reads; empty when the route accounts for every read. */
function problems(report, want) {
  const out = [];
  for (const [skill, row] of Object.entries(report.skills)) {
    const w = want[skill] ?? { entryReads: 0, entryBytes: 0, referenceReads: 0, referenceBytes: 0, unresolved: 0 };
    for (const k of Object.keys(w)) if (row[k] !== w[k]) out.push(`${skill}.${k}: ${row[k]} != ${w[k]}`);
  }
  if (report.totals.unresolved !== 0) out.push(`unresolved: ${report.totals.unresolved}`);
  return out;
}

const bytes = (tree, files) => files.reduce((t, f) => t + statSync(join(REPO, tree, f)).size, 0);

test("AC-issues-4: each saved route reads exactly the files its steps select, in order", () => {
  for (const [name, route] of Object.entries(ROUTES)) {
    assert.deepEqual(routeFiles(readFileSync(join(EXAMPLES, name), "utf8")), route.map(([f]) => f), name);
  }
});

test("AC-issues-4: the kit text selects each file of both routes", () => {
  for (const tree of TREES) {
    for (const [file, lines] of Object.entries(SOURCE)) {
      const text = readFileSync(join(REPO, tree, file), "utf8");
      for (const line of lines) assert.ok(text.includes(line), `${tree}/${file} no longer says: ${line}`);
    }
  }
});

test("AC-issues-4: each route replayed separately per skill tree matches the sum of actual UTF-8 file sizes, zero unresolved", () => {
  for (const tree of TREES) {
    const shared = bytes(tree, SHARED.map(([f]) => f));
    for (const [name, route] of Object.entries(ROUTES)) {
      const files = route.map(([f]) => f);
      const report = replay(tree, join(EXAMPLES, name));
      assert.equal(report.files, 1);
      assert.deepEqual(problems(report, expected(tree, files)), [], `${tree} ${name}`);
      assert.equal(report.totals.unresolved, 0);
      assert.equal(report.totals.entryBytes + report.totals.referenceBytes, bytes(tree, files));
      process.stdout.write(`${tree} ${name}: ${report.totals.entryReads} entry reads ${report.totals.entryBytes} B, `
        + `${report.totals.referenceReads} reference reads ${report.totals.referenceBytes} B, shared ${shared} B, `
        + `route-only ${bytes(tree, files) - shared} B\n`);
    }
  }
});

test("AC-issues-4: creating on GitHub costs only the entry; recording locally adds exactly local-issues.md", () => {
  for (const tree of TREES) {
    const first = replay(tree, join(EXAMPLES, "first.txt"));
    const second = replay(tree, join(EXAMPLES, "second.txt"));
    const entry = statSync(join(REPO, tree, "issues/SKILL.md")).size;
    const traced = statSync(join(REPO, tree, TRACED)).size;
    assert.equal(first.skills.issues.entryReads, 1);
    assert.equal(first.skills.issues.referenceReads, 0);
    assert.equal(first.totals.entryBytes + first.totals.referenceBytes, entry);
    assert.equal(second.skills.issues.entryReads, 1);
    assert.equal(second.skills.issues.referenceReads, 1);
    assert.equal(second.skills.issues.referenceBytes, traced);
    // Signed difference, second minus first: the local route's only extra cost is the traced reference.
    const diff = (second.totals.entryBytes + second.totals.referenceBytes) - (first.totals.entryBytes + first.totals.referenceBytes);
    assert.equal(diff, traced);
    assert.equal(second.skills.issues.entryBytes, first.skills.issues.entryBytes);
  }
});

test("AC-issues-4 catches: a route that skips local-issues.md, or counts only the entry file", () => {
  const tree = TREES[0];
  const want = expected(tree, ROUTES["second.txt"].map(([f]) => f));
  const size = statSync(join(REPO, tree, TRACED)).size;
  const dir = tmp("onrails-lean-local-issues-");
  const lines = readFileSync(join(EXAMPLES, "second.txt"), "utf8").split("\n").filter((l) => !l.endsWith("/local-issues.md"));
  put(dir, "skipped.txt", lines.join("\n"));
  const skipped = replay(tree, join(dir, "skipped.txt"));
  assert.deepEqual(problems(skipped, want), [`issues.referenceReads: 0 != 1`, `issues.referenceBytes: 0 != ${size}`]);
  const full = replay(tree, join(EXAMPLES, "second.txt"));
  assert.deepEqual(problems(full, want), []);
  const entryOnly = structuredClone(full);
  entryOnly.skills.issues.referenceReads = 0;
  entryOnly.skills.issues.referenceBytes = 0;
  assert.equal(problems(entryOnly, want).length, 2);
});
