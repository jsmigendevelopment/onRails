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

// #2688: the two cut rules leave startup and live at their use sites, in the master copy and every synced mirror.
const KIT = "plugin/cli/kit/files/core/";
const USE_SITES = [
  ["skills/dependencies/SKILL.md", "an open-source library first, then a free-tier service, then build it yourself"],
  ["skills/routing/SKILL.md", "Split every agent job into small, single-purpose tasks before it runs"],
  ["skills/coordinate/SKILL.md", "Split every agent job into small, single-purpose tasks before it runs"],
];

test("AC-2688-1: the reuse order and one-brief rule moved out of AGENTS.md to their use sites", () => {
  for (const file of ["AGENTS.md", `${KIT}AGENTS.md`]) {
    const agents = read(file);
    assert.doesNotMatch(agents, /Reuse before you build/, file);
    assert.doesNotMatch(agents, /One brief, one job/, file);
    assert.match(agents, /^2\. \*\*Library first:\*\*/m, `${file} keeps the separate Library first rule`);
    for (const n of [11, 12, 13, 14, 15, 16, 17, 19]) assert.match(agents, new RegExp(`^${n}\\. \\*\\*`, "m"), `${file} keeps rule ${n}`);
  }
  for (const root of ["", KIT]) {
    for (const dir of [".agents/", ".claude/"]) {
      for (const [path, text] of USE_SITES) assert.ok(read(`${root}${dir}${path}`).includes(text), `${root}${dir}${path}`);
    }
  }
  const rows = tableRows().filter((r) => r.kind === "rule" && ["Reuse before you build", "One brief, one job"].includes(r.name));
  assert.equal(rows.length, 2);
  for (const row of rows) assert.equal(row.decision, "cut");
  assert.doesNotMatch(read("docs/lean-core.md"), /needs an issue/);
});
