// #3893 slice 4: the pr-security description is shorter, so both hosts load fewer bytes before the first turn. The
// test measures the skills listing with the existing startup measurement (scripts/lean/context-size.mjs) on two copies
// of each host's skills folder that differ only in the pr-security description line: the original and the new one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmp } from "./helpers.mjs";
import { TARGETS, skillListing } from "../../scripts/lean/context-size.mjs";
import { description } from "../../scripts/skill-descriptions.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SKILL = "pr-security";
// The description on aimain before #3893 (731cd7eb), the same on both hosts: 104 UTF-8 bytes.
const ORIGINAL = 'Use to check a risky-lane pull request for security problems ("security review", "is it safe to merge").';
// One quoted phrase per distinct use: asking for the security review, and asking whether a risky PR is safe to merge.
const PHRASES = ['"security review"', '"is it safe to merge"'];

const read = (dir) => readFileSync(join(ROOT, dir, SKILL, "SKILL.md"), "utf8");
const bytes = (text) => Buffer.byteLength(text, "utf8");

/** The pr-security listing bytes and the host's total listing bytes for a copy of `dir` holding `desc`. */
function measure(dir, desc) {
  const copy = join(tmp("onrails-pr-security-"), "skills");
  cpSync(join(ROOT, dir), copy, { recursive: true });
  const file = join(copy, SKILL, "SKILL.md");
  const text = readFileSync(file, "utf8");
  writeFileSync(file, text.replace(/^description:.*$/m, () => `description: ${desc}`));
  const listing = skillListing(copy);
  return { total: listing.bytes, skill: listing.skills.find((s) => s.skill === SKILL).bytes };
}

test("AC-12282100-7: WHEN the startup measurement compares the old and new pr-security descriptions THEN both hosts load fewer bytes", () => {
  assert.equal(bytes(ORIGINAL), 104, "the recorded original is the 104-byte description");
  const dirs = Object.values(TARGETS).map((t) => t.skills);
  assert.deepEqual(dirs.sort(), [".agents/skills", ".claude/skills"]);
  const current = dirs.map((dir) => description(read(dir)));
  assert.equal(current[0], current[1], "both host copies carry the same description");
  const now = current[0];
  assert.ok(bytes(now) < bytes(ORIGINAL), `the new description (${bytes(now)} B) is shorter than ${bytes(ORIGINAL)} B`);
  for (const dir of dirs) {
    const before = measure(dir, ORIGINAL);
    const after = measure(dir, now);
    const saved = bytes(ORIGINAL) - bytes(now);
    assert.equal(before.skill - after.skill, saved, `${dir}: the pr-security line shrinks by ${saved} B`);
    assert.equal(before.total - after.total, saved, `${dir}: the host's startup listing shrinks by ${saved} B`);
    // The file on disk is the measured one: the real listing carries the new line, not the original.
    const real = skillListing(join(ROOT, dir)).skills.find((s) => s.skill === SKILL).bytes;
    assert.equal(real, after.skill, `${dir} loads the new description`);
  }
});

test("AC-12282100-7: the new pr-security description keeps one quoted example per use, distinct from general review", () => {
  for (const dir of [".agents/skills", ".claude/skills"]) {
    const desc = description(read(dir));
    assert.match(desc, /^Use /, `${dir}: starts with "Use"`);
    // The job words lean-list-pr-review.test.mjs (#2735) pins: the risky lane sets it apart from pr-review.
    assert.match(desc, /risky-lane pull request/, `${dir}: names the risky-lane pull request`);
    assert.match(desc, /security problems/, `${dir}: names the security problems it looks for`);
    for (const p of PHRASES) assert.ok(desc.includes(p), `${dir}: keeps ${p}`);
    const quoted = desc.match(/"[^"]+"/g) ?? [];
    assert.deepEqual(quoted, PHRASES, `${dir}: exactly the two quoted examples`);
    // The general reviewer's phrases stay with pr-review.
    const review = description(readFileSync(join(ROOT, dir, "pr-review", "SKILL.md"), "utf8"));
    for (const p of review.match(/"[^"]+"/g) ?? []) assert.ok(!desc.includes(p), `${dir}: ${p} stays with pr-review`);
  }
});
