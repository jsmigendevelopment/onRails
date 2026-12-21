// #2379: skill descriptions stay short, and the trigger check's fixture stays honest.
// AC-2379-1: every description is at most 260 bytes, in both skill folders.
// AC-2379-2: the 20 prompts are real (each is text from an eval scenario's prompt.md), each expects only skills that
// exist (or "none"), the selector's brief never shows the expected picks, and score() fails a changed or wrong pick.
// The model run itself is recorded in evals/skill-triggers/README.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { measure } from "../../scripts/skill-descriptions.mjs";
import { brief, descriptions, prompts, score } from "../skill-triggers/selector.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

test("AC-2379-1: WHEN the skill descriptions are measured THEN each one in .agents/skills and plugin/skills is at most 260 bytes", () => {
  for (const dir of [".agents/skills", "plugin/skills"]) {
    const skills = measure(join(ROOT, dir));
    assert.ok(skills.length > 0, `${dir} has skills`);
    for (const { file, bytes } of skills) {
      assert.notEqual(bytes, null, `${file} has a one-line description`);
      assert.ok(bytes <= 260, `${file}: ${bytes} bytes`);
    }
  }
});

test("AC-2379-2: WHEN the trigger fixture loads THEN it has 20 real prompts, each expecting known skills, and the brief hides the expected picks", () => {
  const list = prompts();
  assert.equal(list.length, 20);
  assert.equal(new Set(list.map((p) => p.id)).size, 20, "ids are unique");
  const now = Object.keys(descriptions("now"));
  const before = Object.keys(descriptions("before"));
  assert.deepEqual([...before].sort(), [...now].sort(), "the snapshot covers exactly the current skills");
  for (const { id, source, prompt, expect } of list) {
    const text = readFileSync(join(ROOT, source), "utf8").replace(/\s+/g, " ");
    assert.ok(text.includes(prompt.replace(/\s+/g, " ")), `${id}'s prompt is text from ${source}`);
    assert.ok(expect.length > 0 && expect.every((s) => s === "none" || now.includes(s)), `${id} expects known skills`);
  }
  for (const which of ["before", "now"]) {
    assert.doesNotMatch(brief(which), /expect|source|evals\/scenarios/, `${which} brief hides the answers`);
  }
});

test("AC-2379-2: WHEN two pick files are scored THEN only same, expected picks pass", () => {
  const right = Object.fromEntries(prompts().map(({ id, expect }) => [id, expect[0]]));
  assert.equal(score(right, right).pass, true);
  assert.equal(score(right, { ...right, t04: "coordinate" }).pass, false, "a changed pick fails");
  assert.equal(score({ ...right, t09: "afk" }, { ...right, t09: "afk" }).pass, false, "the same wrong pick fails");
  const { t20, ...missing } = right;
  assert.equal(score(right, missing).pass, false, "a missing pick fails");
});
