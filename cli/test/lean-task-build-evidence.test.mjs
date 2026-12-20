import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// #3051 slice 5: build/references/evidence.md gets a route after its opening paragraph. Looking up the skill
// invocation experiment reads that paragraph (who ran it, on which models, how many runs, the re-test caveat), the
// route, the table's two header lines and three rows, then stops. The file's master is guide/evidence.md
// (scripts/sync-copies.mjs), so all three must match. A shorter read must not split a finding from its sample sizes,
// results, limitations or source.
const MASTER = "guide/evidence.md";
const SOURCE = ".agents/skills/build/references/evidence.md";
const COPY = ".claude/skills/build/references/evidence.md";
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");
// The whole file on 42d8d9313 (and on aimain eada98c9), which every caller read before the route.
const BEFORE_BYTES = 3993;

const text = read(SOURCE);
const bytes = (s) => Buffer.byteLength(s, "utf8");
const lines = text.split("\n");
const intro = lines.find((l) => l.startsWith("Some of this workflow comes from")) ?? "";
const route = lines.find((l) => l.startsWith("**Where to stop.**")) ?? "";
const head = lines.filter((l) => l.startsWith("|")).slice(0, 2);
const rows = lines.filter((l) => l.startsWith("|")).slice(2);
const cells = (row) => row.split("|").slice(1, -1).map((c) => c.trim());
const finding = (name) => rows.findIndex((r) => cells(r)[0] === name);
// What a reader reads for one finding, plus `extra` rows after it.
const pathFor = (name, extra = 0) => {
  const i = finding(name);
  return [intro, route, ...head, ...rows.slice(i, i + 1 + extra)].map((l) => `${l}\n`).join("");
};
const SKILL = "Naming a skill in the request";

test("AC-1913015-1: WHEN looking up the skill invocation experiment THEN its sample sizes, results, limitations and sources stay together", () => {
  assert.equal(read(COPY), text, `${COPY} is a synced copy of ${SOURCE}`);
  assert.equal(read(MASTER), text, `${SOURCE} is a synced copy of ${MASTER}`);
  // The route comes after the paragraph it points back to, and before the table.
  assert.ok(text.indexOf(intro) < text.indexOf(route) && text.indexOf(route) < text.indexOf(head[0]), "intro, route, table, in order");
  assert.match(route, /^\*\*Where to stop\.\*\* Looking up one finding\? Read the paragraph above, the table's two header lines and that finding's row \(search the Finding column\), then stop:/);
  assert.match(route, / Naming a skill in a request: that row and the two after it\./);
  assert.deepEqual(head, ["| Finding | Result | Source |", "|---|---|---|"]);
  const path = pathFor(SKILL, 2);
  // Limitations: who, which models, how small, how many runs, and the re-test caveat.
  assert.match(path, /my November 2026 experiments on AI coding agents and an independent audit of this kit/);
  assert.match(path, /mostly small models \(Haiku 5\.5 and Sonnet 5\.5 at low effort\) in Claude Code, one small test project, 5 to 30 runs per setting\./);
  assert.match(path, /Treat it as strong hints, not laws, and \*\*re-test anything you rely on when your model changes\.\*\*/);
  // The experiment itself, then the two findings that qualify it, each with its sample sizes and source.
  assert.deepEqual(rows.slice(finding(SKILL), finding(SKILL) + 3).map(cells), [
    [SKILL, "Four installed skills that nobody mentioned loaded 0 of 40 times on a small model. One sentence naming the skill: 20 of 20. An earlier test of a different skill: 0 of 50, then 50 of 50.", "Audit + my test"],
    ["A list of skills in `AGENTS.md`", "Helped one skill in four on a small model, and changed nothing on a large one.", "Audit"],
    ["It depends on the model", "The same request loaded the security skill 0 of 10 times on Haiku 5.5 and 10 of 10 on Opus 5.5.", "Audit"],
  ]);
  for (const row of rows.slice(finding(SKILL), finding(SKILL) + 3)) assert.ok(path.includes(row), "each row is on the path whole");
});

test("AC-1913015-1: WHEN looking up any other finding THEN the same route reaches its row whole, and the table keeps every finding", () => {
  // The alternate route: any one finding, found by name in the Finding column.
  assert.deepEqual(rows.map((r) => cells(r)[0]), [
    "Stating decisions up front", "\"You may ask\" vs. \"ask three\"", SKILL, "A list of skills in `AGENTS.md`",
    "It depends on the model", "Reviewer effort", "What the reviewer sees", "\"Done\" is a claim",
    "Acceptance tests written first, run by someone else", "Several reviewers on risky changes", "Big reading lists are expensive",
    "Generated instruction files", "Long interviews", "AI-built apps in production", "Per-action approval prompts",
    "Shouting at the model", "Thin steps in the plan", "Small changes are easier to review", "A model checking its own plan",
  ]);
  for (const r of rows) {
    const [name, result, source] = cells(r);
    assert.equal(cells(r).length, 3, `${name}: three cells`);
    assert.ok(result && source, `${name}: a result and a source on its own row`);
    assert.equal(rows.filter((x) => cells(x)[0] === name).length, 1, `${name}: one row, so a search lands once`);
  }
  // testing.md cites this row's numbers; the alternate path still carries them and their source.
  assert.match(pathFor("Acceptance tests written first, run by someone else"), /Added 34–48 points on one benchmark and 7\.6 on a second, against no tests\. \| Published \|/);
  assert.match(route, / A rule's whole basis: the whole table\.$/);
});

test("AC-1913015-2 support: WHEN replaying either path THEN it reads fewer UTF-8 bytes than the whole file did", () => {
  const skillRead = bytes(pathFor(SKILL, 2));
  const otherRead = bytes(pathFor("Reviewer effort"));
  assert.ok(skillRead < BEFORE_BYTES, `the skill experiment reads ${skillRead} B, under ${BEFORE_BYTES} B`);
  assert.ok(otherRead < BEFORE_BYTES, `one other finding reads ${otherRead} B, under ${BEFORE_BYTES} B`);
});
