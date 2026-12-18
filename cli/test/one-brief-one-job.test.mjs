import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tmp } from "./helpers.mjs";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const root = fileURLToPath(new URL("../../", import.meta.url));
// The one copy check for AC-1192-5 and AC-1206: compare raw bytes, because two different
// invalid UTF-8 bytes decode to the same replacement character. Paths are repo-relative or absolute.
const assertCopyMatches = (sourcePath, copyPath) =>
  assert.ok(readFileSync(resolve(root, sourcePath)).equals(readFileSync(resolve(root, copyPath))), `${copyPath} must match ${sourcePath} byte for byte`);
const section = (text, title) => text.split(`## ${title}\n`)[1].split("\n## ")[0];
const liveThread = (text) => text.split("\n").find((line) => line.startsWith("**Started by the person in the live thread**")) ?? "";

test("AC-1192-1: WHEN a research brief names several questions THEN the helper finishes every lookup before any step 2 research worker starts", () => {
  const stepOne = section(read(".agents/skills/research/SKILL.md"), "How").split("\n2. ")[0];
  assert.match(stepOne, /The background research helper runs all of step 1 for a request from the live thread\./);
  assert.match(stepOne, /Check `docs\/research\/README\.md` for each named question\./);
  assert.match(stepOne, /Check the person's research library for each named question if they have one\./);
  assert.match(stepOne, /Look up every named question before starting any step 2 research worker\./);
  assert.match(stepOne, /Reuse each `current` dossier and finish that question here\./);
  assert.match(stepOne, /Only questions without a `current` dossier go to step 2\./);
});

test("AC-1192-1: WHEN a step 2 worker gets the old two-question brief THEN it runs step 1 first", () => {
  const brief = "You're the step 2 research worker. How should the builder find failures before editing, and which findings should block a normal PR?";
  const stepOne = section(read(".agents/skills/research/SKILL.md"), "How").split("\n2. ")[0];

  assert.ok(stepOne.includes(`“${brief}” starts at step 1.`), "The old handoff must start with dossier lookup");
  assert.match(stepOne, /Start at step 2 only if your brief names exactly one question and says step 1 ran and found no `current` dossier for that question\. Otherwise, run step 1 yourself\./);
  assert.match(stepOne, /Tell each worker that step 1 ran and found no `current` dossier for its question\./);
});

test("AC-1192-2: WHEN the live thread gets one research question THEN it hands off at once and the helper keeps the brief", () => {
  const research = read(".agents/skills/research/SKILL.md");
  const stepOne = section(research, "How").split("\n2. ")[0];

  assert.match(stepOne, /If there is one question, keep the brief\./);
  assert.match(liveThread(research), /Start a research thread in the background at once[^\n]*as the step 1 helper\.[^\n]*end the turn/);
});

test("AC-1192-2: the live thread hands off before any index read", () => {
  const entry = liveThread(read(".agents/skills/research/SKILL.md"));

  assert.match(entry, /\)\? Start a research thread in the background at once with the person's words, as the step 1 helper\. Hand off before any lookup, including the repo index\./);
});

test("AC-1192-3: WHEN routing routes a sub-agent brief THEN it requires one question or one deliverable and splits a brief with two first", () => {
  const rules = section(read(".agents/skills/routing/SKILL.md"), "Rules");
  const rule = rules.split("\n").find((line) => line.startsWith("- **One brief, one job.")) ?? "";
  assert.match(rule, /Each sub-agent brief carries one question or one deliverable\./);
  assert.match(rule, /Split a brief with two or more before you route it\./);
});

// #2688 moved this rule out of AGENTS.md: routing and the coordinator's dispatch step now carry it.
test("AC-1192-4: WHEN routing or coordinate dispatches a job THEN a rule splits every agent job into single-purpose tasks", () => {
  const routing = section(read(".agents/skills/routing/SKILL.md"), "Rules").split("\n").find((line) => line.startsWith("- **One brief, one job.")) ?? "";
  assert.match(routing, /Split every agent job into small, single-purpose tasks before it runs\./);
  const dispatch = read(".agents/skills/coordinate/SKILL.md").split("\n4. **Start one fresh builder")[1].split("\n5. ")[0];
  const rule = dispatch.split("\n").find((line) => line.includes("**One brief, one job** (`routing`")) ?? "";
  assert.match(rule, /Split every agent job into small, single-purpose tasks before it runs/);
  assert.doesNotMatch(section(read("AGENTS.md"), "Standing rules"), /One brief, one job/);
});

test("AC-1192-5: WHEN the kit is synced THEN the research, routing and coordinate rules and AGENTS.md match the source", () => {
  const kit = "plugin/cli/kit/files/core";
  const skillRules = [
    ["research/SKILL.md", /If there are several, write one brief per question\. Name the question in each brief\./],
    ["research/references/desk-research.md", /Before you start, check the brief in step 1 of \[`research`\]\(\.\.\/SKILL\.md\)\./],
    ["routing/SKILL.md", /Each sub-agent brief carries one question or one deliverable\. Split a brief with two or more before you route it\./],
    ["coordinate/SKILL.md", /\*\*One brief, one job\*\* \(`routing`, Rules\)\. Split every agent job into small, single-purpose tasks before it runs/],
  ];
  const copyRoots = [".claude/skills", `${kit}/.agents/skills`, `${kit}/.claude/skills`];

  for (const [file, rule] of skillRules) {
    const source = `.agents/skills/${file}`;
    const expected = read(source);
    assert.match(expected, rule, `${source} must include its one-brief rule`);
    for (const root of copyRoots) {
      const copy = `${root}/${file}`;
      assertCopyMatches(source, copy);
    }
  }

  assert.doesNotMatch(section(read("AGENTS.md"), "Standing rules"), /One brief, one job/);
  assertCopyMatches("AGENTS.md", `${kit}/AGENTS.md`);
});

const withPair = (sourceTail, copyTail, run) => {
  const dir = tmp("one-brief-");
  const source = join(dir, "source.md");
  const copy = join(dir, "copy.md");
  writeFileSync(source, Buffer.concat([Buffer.from("rule\n"), Buffer.from(sourceTail)]));
  writeFileSync(copy, Buffer.concat([Buffer.from("rule\n"), Buffer.from(copyTail)]));
  run(source, copy);
};

test("AC-1206-1: WHEN a copy differs from its source only in an invalid UTF-8 byte THEN the test fails", () => {
  withPair([0xff], [0xfe], (source, copy) => {
    assert.equal(readFileSync(source, "utf8"), readFileSync(copy, "utf8"), "decoded strings hide the difference");
    assert.throws(() => assertCopyMatches(source, copy), assert.AssertionError);
  });
});

test("AC-1206-2: WHEN every copy matches its source byte for byte THEN the test passes", () => {
  withPair([0xff], [0xff], (source, copy) => assert.doesNotThrow(() => assertCopyMatches(source, copy)));
});
