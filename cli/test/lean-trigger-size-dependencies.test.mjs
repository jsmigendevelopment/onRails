// #3893 slice 1: the dependencies description is shorter on both hosts and still fires on choosing, adding or
// upgrading a package and on checking its licence. The saving is measured with the startup measurement itself, on two
// copies of the skill that differ only in that one description line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { skillListing } from "../../scripts/lean/context-size.mjs";
import { description } from "../../scripts/skill-descriptions.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const HOSTS = [".agents/skills", ".claude/skills"];
const SKILL = "dependencies";
// The description on aimain ca1dc10d, 128 UTF-8 bytes, the same on both hosts.
const BEFORE = 'Use when choosing, adding or upgrading a package, or checking its licence ("which package should we use", "is this licence ok").';
// One quoted example per distinct use, and the jobs the quotes stand for, so a dropped trigger fails.
const KEEPS = [/choosing/, /adding/, /upgrading/, /licence/, /"which package should we use"/, /"is this licence ok"/];

const read = (dir) => readFileSync(join(root, dir, SKILL, "SKILL.md"), "utf8");

/** The listing bytes of a skills folder holding only this skill, with `text` as its SKILL.md. */
function listed(text) {
  const dir = mkdtempSync(join(tmpdir(), "lean-dependencies-"));
  try {
    mkdirSync(join(dir, SKILL));
    writeFileSync(join(dir, SKILL, "SKILL.md"), text);
    return skillListing(dir).bytes;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("AC-12282100-1: WHEN the startup measurement compares the old and new dependencies descriptions on otherwise identical files THEN both hosts load fewer bytes", () => {
  assert.equal(Buffer.byteLength(BEFORE, "utf8"), 128, "the recorded prior description is 128 B");
  for (const dir of HOSTS) {
    const now = read(dir);
    const desc = description(now);
    assert.ok(desc, `${dir}/${SKILL} has a one-line description`);
    assert.notEqual(desc, BEFORE, `${dir}/${SKILL} no longer loads the old text`);
    const old = now.replace(/^description:.*$/m, `description: ${BEFORE}`);
    assert.notEqual(old, now, `${dir}: only the description line differs`);
    const [before, after] = [listed(old), listed(now)];
    assert.ok(after < before, `${dir}: ${before} B before, ${after} B after`);
    for (const keep of KEEPS) assert.match(desc, keep, `${dir}/${SKILL} still covers ${keep}`);
  }
  assert.equal(read(HOSTS[1]), read(HOSTS[0]), "both host copies match");
});
