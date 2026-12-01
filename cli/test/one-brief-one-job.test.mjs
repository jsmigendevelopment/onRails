import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const section = (text, title) => text.split(`## ${title}\n`)[1].split("\n## ")[0];

test("AC-1192-1: WHEN a research brief names several questions THEN step 1 looks up every question before starting any research thread", () => {
  const stepOne = section(read(".agents/skills/research/SKILL.md"), "How").split("\n2. ")[0];
  assert.match(stepOne, /Look up every named question before starting any research thread\./);
  assert.match(stepOne, /Reuse each `current` dossier and finish that question here\./);
  assert.match(stepOne, /Only questions without a `current` dossier go to step 2\./);
});

test("AC-1192-3: WHEN routing routes a sub-agent brief THEN it requires one question or one deliverable and splits a brief with two first", () => {
  const rules = section(read(".agents/skills/routing/SKILL.md"), "Rules");
  const rule = rules.split("\n").find((line) => line.startsWith("- **One brief, one job.")) ?? "";
  assert.match(rule, /Each sub-agent brief carries one question or one deliverable\./);
  assert.match(rule, /Split a brief with two or more before you route it\./);
});

test("AC-1192-4: WHEN AGENTS.md is read THEN a standing rule splits every agent job into single-purpose tasks and points to routing", () => {
  const rules = section(read("AGENTS.md"), "Standing rules");
  const rule = rules.split("\n").find((line) => /^\d+\. \*\*One brief, one job\./.test(line)) ?? "";
  assert.match(rule, /Split every agent job into small, single-purpose tasks before it runs\./);
  assert.match(rule, /See `routing`\./);
});

test("AC-1192-5: WHEN the kit is synced THEN the research and routing rules and AGENTS.md rule 18 match the source", () => {
  const kit = "plugin/cli/kit/files/core";
  const skillRules = [
    ["research/SKILL.md", /If there are several, write one brief per question\. Name the question in each brief\./],
    ["research/references/desk-research.md", /Before you start, check the brief in step 1 of \[`research`\]\(\.\.\/SKILL\.md\)\./],
    ["routing/SKILL.md", /Each sub-agent brief carries one question or one deliverable\. Split a brief with two or more before you route it\./],
  ];
  const copyRoots = [".claude/skills", `${kit}/.agents/skills`, `${kit}/.claude/skills`];

  for (const [file, rule] of skillRules) {
    const source = `.agents/skills/${file}`;
    const expected = read(source);
    assert.match(expected, rule, `${source} must include its one-brief rule`);
    for (const root of copyRoots) {
      const copy = `${root}/${file}`;
      assert.equal(read(copy), expected, `${copy} must match ${source}`);
    }
  }

  const agents = read("AGENTS.md");
  assert.match(section(agents, "Standing rules"), /^18\. \*\*One brief, one job\.\*\*/m);
  assert.equal(read(`${kit}/AGENTS.md`), agents, "The plugin kit AGENTS.md must match AGENTS.md");
});
