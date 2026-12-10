// #1790: every session loads every skill's description, so each is capped at 250 bytes, and sync-skills.mjs --check
// (in the local gate) fails a longer one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "./child.mjs";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_DESCRIPTION_BYTES, descriptionProblems, measure } from "../../scripts/skill-descriptions.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SKILLS = join(REPO, ".agents", "skills");
// The folders sync-skills.mjs --check reads, as cli/test/copies-generated.test.mjs copies them.
const SYNCED = ["scripts", "guide", ".agents/skills", ".claude/skills", ".github/ISSUE_TEMPLATE", "plugin/skills", "cli/src", "stacks/tanstack-start/scripts/suspicious", "templates/research-library"];
const check = (cwd) => spawnSync(process.execPath, [join(cwd, "scripts", "sync-skills.mjs"), "--check"], { cwd, encoding: "utf8", env: safeEnv() });

/** A copy of the synced folders whose name skill, master and mirror alike, has a description of `bytes` bytes. */
function repoWithDescription(bytes) {
  const repo = tmp("onrails-descriptions-");
  for (const folder of SYNCED) cpSync(join(REPO, folder), join(repo, folder), { recursive: true });
  const value = "Use when naming an app (" + "x".repeat(bytes - "Use when naming an app ()".length) + ")";
  assert.equal(Buffer.byteLength(value), bytes);
  for (const mirror of [".agents/skills", ".claude/skills"]) {
    const file = join(repo, mirror, "name", "SKILL.md");
    writeFileSync(file, readFileSync(file, "utf8").replace(/^description: .*$/m, `description: ${value}`));
  }
  return repo;
}

test("AC-1790-1: WHEN a description is 251 bytes THEN sync-skills.mjs --check fails and names it; at 250 bytes it passes", () => {
  const over = check(repoWithDescription(MAX_DESCRIPTION_BYTES + 1));
  assert.equal(over.status, 1, over.stdout + over.stderr);
  assert.match(over.stderr, /description is 251 bytes, over 250: \.agents\/skills\/name\/SKILL\.md/);
  const at = check(repoWithDescription(MAX_DESCRIPTION_BYTES));
  assert.equal(at.status, 0, at.stdout + at.stderr);
});

test("AC-1790-1: WHEN the kit's core skills are read THEN every description is one line of at most 250 bytes", () => {
  assert.equal(MAX_DESCRIPTION_BYTES, 250);
  assert.deepEqual(descriptionProblems(SKILLS), []);
  const sync = check(REPO);
  assert.equal(sync.status, 0, sync.stdout + sync.stderr);
});

test("AC-1790-1: WHEN a description is missing, a block scalar, carried past its line or given twice THEN the check names the skill", () => {
  const dir = tmp("onrails-descriptions-");
  const cases = ["plain", "folded", "missing", "continued", "blank-gap", "quoted", "wrapped-quote", "twice"];
  for (const name of cases) cpSync(join(SKILLS, "name"), join(dir, name), { recursive: true });
  const edit = (name, line) => {
    const file = join(dir, name, "SKILL.md");
    writeFileSync(file, readFileSync(file, "utf8").replace(/^description: .*$/m, line));
  };
  edit("folded", "description: >\n  Use when naming an app.");
  edit("missing", "title: Name");
  // YAML reads each of these as one value longer than its first line: 325 bytes for "continued".
  edit("continued", `description: Use when a thing happens\n  ${"x".repeat(300)}`);
  edit("blank-gap", `description: Use when a thing happens\n\n  ${"x".repeat(300)}`);
  edit("quoted", `description: "Use when naming an app,\n  ${"x".repeat(300)}"`);
  edit("wrapped-quote", `description: "Use when naming an app,\n${"x".repeat(300)}"`);
  edit("twice", `description: Use when naming an app.\ndescription: ${"x".repeat(300)}`);
  assert.deepEqual(
    descriptionProblems(dir),
    cases.filter((name) => name !== "plain").sort().map((name) => `no one-line description: ${join(dir, name, "SKILL.md")}`),
  );
});

// Each line replaces the name skill's description line. PyYAML 6.0.3 reads every "fails" case as a description over
// 250 bytes, or cannot parse it; each "passes" case it reads as the bytes given.
const LONG = "x".repeat(300);
const FAILS = {
  "key-spaced": `description: Use when naming.\ndescription : ${LONG}`,
  "key-double-quoted": `description: Use when naming.\n"description": ${LONG}`,
  "key-single-quoted": `description: Use when naming.\n'description': ${LONG}`,
  "key-explicit": `description: Use when naming.\n? description\n: ${LONG}`,
  "key-alias": `description: Use when naming.\nlong: &k description\n*k : ${LONG}`,
  "key-escaped": `description: Use when naming.\n"descr\\x69ption": ${LONG}`,
  "alias": `long: &a ${LONG}\ndescription: *a`,
  "escape-l": `description: "${"\\L".repeat(124)}"`,
  "escape-p": `description: "${"\\P".repeat(124)}"`,
  "flow-list": `description: [Use when,\n${LONG}]`,
  "flow-map": `description: {Use when: naming,\nmore: ${LONG}}`,
  "lone-cr": `description: Use when naming.\nlong: x\rdescription: ${LONG}`,
  "lone-cr-continued": `description: Use when naming.\r  ${LONG}`,
  "line-separator": `description: Use when naming.\nlong: x description: ${LONG}`,
  "next-line": `description: Use when naming.\nlong: x\u0085description: ${LONG}`,
  "plain-colon": "description: Use when naming: an app.",
  "plain-ends-colon": "description: Use when naming an app:",
  "second-block": `description: Use when naming.\n---\ndescription: ${LONG}`,
};
const PASSES = {
  "plain": ["description: Use when naming an app.", 23],
  "single-quoted": ["description: 'It''s for naming: an app.'", 24],
  "double-quoted": [`description: "Use when naming: an app #1."`, 27],
};

test("AC-1790-1: WHEN a description is keyed, aliased, escaped, in a flow, split by a line break YAML sees or not plain THEN the check names the skill; plain and quoted values pass at the bytes YAML reads", () => {
  const dir = tmp("onrails-descriptions-");
  const cases = { ...FAILS, ...Object.fromEntries(Object.entries(PASSES).map(([name, [line]]) => [name, line])) };
  for (const [name, line] of Object.entries(cases)) {
    cpSync(join(SKILLS, "name"), join(dir, name), { recursive: true });
    const file = join(dir, name, "SKILL.md");
    writeFileSync(file, readFileSync(file, "utf8").replace(/^description: .*$/m, () => line));
  }
  assert.deepEqual(
    descriptionProblems(dir),
    Object.keys(FAILS).map((name) => join(dir, name, "SKILL.md")).sort().map((file) => `no one-line description: ${file}`),
  );
  const bytes = Object.fromEntries(measure(dir).map(({ file, bytes }) => [file, bytes]));
  for (const [name, [, expected]] of Object.entries(PASSES)) assert.equal(bytes[join(dir, name, "SKILL.md")], expected, name);
});

test("AC-1790-2: WHEN every core skill's description is added up THEN the total is at most 6 KB", () => {
  const skills = measure(SKILLS);
  assert.ok(skills.length > 30, `${skills.length} core skills read`);
  const total = skills.reduce((sum, { bytes }) => sum + bytes, 0);
  assert.ok(total <= 6 * 1024, `the descriptions add up to ${total} bytes, over 6 KB`);
});
