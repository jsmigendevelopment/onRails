// #2735 slice 5: the startup listing carries shorter descriptions for pr-review, pr-security and qa. Each still names
// its own job, and every copy (both hosts in the repo and in the plugin's core kit) matches the canonical master.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { description, measure } from "../../scripts/skill-descriptions.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const MASTER = ".agents/skills";
const HOSTS = [".agents/skills", ".claude/skills"];
const COPIES = [...HOSTS, ...HOSTS.map((dir) => `plugin/cli/kit/files/core/${dir}`)];
const SKILLS = ["pr-review", "pr-security", "qa"];
// The three descriptions' combined UTF-8 bytes on aimain 68b6c576, the same on both hosts.
const BEFORE_BYTES = 445;
// The job each description must still name, so a dropped trigger fails.
const JOBS = {
  "pr-review": [/review a pull request or branch/, /independent reviewer/, /review this PR/],
  "pr-security": [/risky-lane pull request/, /security problems/, /security review/],
  qa: [/real browser/, /check the preview/, /smoke test/],
};

const read = (dir, name) => description(readFileSync(`${root}${dir}/${name}/SKILL.md`, "utf8"));

test("AC-12181905-1: WHEN each host lists these skills THEN their combined UTF-8 description bytes are lower than the same three on the starting revision", () => {
  for (const dir of HOSTS) {
    const listed = new Map(measure(`${root}${dir}`).map(({ file, bytes }) => [file.split("/").at(-2), bytes]));
    for (const name of SKILLS) assert.equal(typeof listed.get(name), "number", `${dir} lists ${name} with a one-line description`);
    const total = SKILLS.reduce((sum, name) => sum + listed.get(name), 0);
    assert.ok(total < BEFORE_BYTES, `${dir}: ${BEFORE_BYTES} B before, ${total} B after`);
  }
});

test("AC-12181905-2: WHEN the three descriptions are read in either copy THEN each still names its distinct job and matches its canonical text", () => {
  for (const name of SKILLS) {
    const canonical = read(MASTER, name);
    assert.ok(canonical, `${MASTER}/${name} has a one-line description`);
    for (const job of JOBS[name]) assert.match(canonical, job, `${name} still names its job`);
    for (const other of SKILLS.filter((n) => n !== name)) assert.notEqual(canonical, read(MASTER, other), `${name} differs from ${other}`);
    for (const dir of COPIES) assert.equal(read(dir, name), canonical, `${dir}/${name} matches ${MASTER}`);
  }
});
