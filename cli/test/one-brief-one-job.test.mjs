import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const section = (text, title) => text.split(`## ${title}\n`)[1].split("\n## ")[0];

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
