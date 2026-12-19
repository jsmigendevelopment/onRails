// #2482: each enforce row of docs/lean-core.md names its guard, guard test and measure in the Compliance table, and
// rule 4's guard (pr-rules.mjs, through decision-signoff.mjs's citationProblems) refuses an uncited decision file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { citationProblems } from "../../.agents/skills/coordinate/scripts/decision-signoff.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const doc = readFileSync(`${ROOT}docs/lean-core.md`, "utf8");

// Synthetic ids that no real decision has. Cites are built at run time, so decision-ids.test.mjs's scan for
// cites of unknown decisions doesn't read these fixtures as the kit citing them.
const cite = (id) => `decision ${id}`;
const changes = (...names) => names.map((filename) => ({ filename, status: "modified" }));

function section(heading) {
  const after = doc.split(`## ${heading}`)[1] ?? "";
  return after.split(/^## /m)[0];
}

const ROW = /^\| (skill|section|rule) \| ([^|]+) \| ([^|]+) \| ([^|]+) \| ([^|]+) \| ([^|]+) \| ([^|]+) \|$/gm;
const enforceRows = () => [...section("Classification (#2481)").matchAll(/^\| (skill|section|rule) \| ([^|]+) \| enforce \|/gm)]
  .map((m) => `${m[1]}:${m[2].trim()}`);
const complianceRows = () => [...section("Compliance (#2482)").matchAll(ROW)].map((m) => ({
  id: `${m[1]}:${m[2].trim()}`,
  cells: m.slice(3).map((c) => c.trim()),
}));
const paths = (cell) => [...cell.matchAll(/`([^`\s]+\/[^`\s]+)`/g)].map((m) => m[1]);

test("AC-2482-1: every enforce row has one Compliance row with a guard, guard test, measure, before and after", () => {
  const enforce = enforceRows();
  assert.ok(enforce.length > 0, "no enforce rows found in the classification table");
  const rows = complianceRows();
  assert.deepEqual(rows.map((r) => r.id).sort(), [...enforce].sort());
  for (const { id, cells } of rows) {
    const [guard, guardTest, measure, before, after] = cells;
    for (const cell of cells) assert.notEqual(cell, "", `${id} has an empty cell`);
    if (guard !== "none yet") assert.ok(paths(guardTest).length > 0, `${id} names a guard but no guard test`);
    for (const path of [...paths(guard), ...paths(guardTest), ...paths(measure)]) {
      assert.ok(existsSync(`${ROOT}${path}`), `${id} names ${path}, which doesn't exist`);
    }
    for (const value of [before, after]) assert.match(value, /^(?:pending|\d+ held, \d+ broke)$/, `${id}: ${value}`);
  }
});

test("AC-2482-2: rule 4's guard passes a cited decision change and fails an uncited one", () => {
  // Passing fixture: the description cites the exact decision the change edits.
  assert.deepEqual(citationProblems(`Adds ${cite("9001-1")}.\n\nCloses #9001`, changes("docs/decisions/9001-1.md", "README.md")), []);
  // Failing fixture: a near-miss id and a bare folder mention earn nothing.
  const problems = citationProblems(`Per ${cite("9001-10")} and docs/decisions/.\n\nCloses #9001`, changes("docs/decisions/9001-1.md"));
  assert.equal(problems.length, 1);
  assert.match(problems[0], /docs\/decisions\/9001-1\.md/);
  assert.match(problems[0], /rule 4/);
});

test("rule 4's guard names each uncited file once, ignores other files and treats a missing body as uncited", () => {
  assert.deepEqual(citationProblems("Closes #9002", changes("docs/decisions.md", "scripts/x.mjs")), []);
  const files = [...changes("docs/decisions/9002-1.md", "docs/decisions/9002-2.md"), { filename: "docs/decisions/9002-1.md", status: "renamed" }];
  const problems = citationProblems(`docs/decisions/9002-2.md\n\nCloses #9002`, files);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /9002-1\.md/);
  assert.equal(citationProblems(null, changes("docs/decisions/9002-3.md")).length, 1);
});

test("pr-rules.mjs runs the citation guard beside the sign-off check", () => {
  const rules = readFileSync(`${ROOT}.agents/skills/coordinate/scripts/pr-rules.mjs`, "utf8");
  assert.match(rules, /if \(touchesDecisions\(files\)\) \{\n\s+problems\.push\(\.\.\.citationProblems\(body, files\)\);/);
});
