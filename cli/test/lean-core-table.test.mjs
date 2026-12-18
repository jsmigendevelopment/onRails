// #2481: the classification table in docs/lean-core.md gives every current skill, AGENTS.md section and standing rule
// exactly one row. Rows for items that a later change removed are allowed, so a merged cut never breaks this test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkCoverage } from "../../scripts/lean/classification-coverage.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(`${ROOT}${path}`, "utf8");

function currentItems() {
  const skills = readdirSync(`${ROOT}.agents/skills`).filter((n) => existsSync(`${ROOT}.agents/skills/${n}/SKILL.md`));
  const agents = read("AGENTS.md");
  const sections = [...agents.matchAll(/^## (.+)$/gm)].map((m) => m[1].trim());
  const rules = [...agents.matchAll(/^\d+\. \*\*(.+?)\*\*/gm)].map((m) => m[1].trim().replace(/[.:]$/, ""));
  return [
    ...skills.map((name) => ({ kind: "skill", name })),
    ...sections.map((name) => ({ kind: "section", name })),
    ...rules.map((name) => ({ kind: "rule", name })),
  ];
}

function tableRows() {
  const section = read("docs/lean-core.md").split("## Classification (#2481)")[1] ?? "";
  return [...section.matchAll(/^\| (skill|section|rule) \| ([^|]+) \| ([^|]+) \| ([^|]+) \|/gm)].map((m) => ({
    kind: m[1],
    name: m[2].trim(),
    decision: m[3].trim(),
    reason: m[4].trim(),
  }));
}

test("every current skill, AGENTS.md section and standing rule has exactly one valid row", () => {
  const items = currentItems();
  assert.ok(items.some((i) => i.kind === "rule"), "no standing rules found in AGENTS.md");
  const result = checkCoverage({ items }, { rows: tableRows() });
  assert.deepEqual(result.missing, []);
  assert.deepEqual(result.repeated, []);
  assert.deepEqual(result.invalid, []);
});
