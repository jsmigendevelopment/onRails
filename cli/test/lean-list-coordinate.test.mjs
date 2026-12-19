// #2735 slice 2: the startup listing carries shorter descriptions for coordinate, routing and ask. Each still names its
// own job, and every copy (both hosts in the repo and in the plugin's core kit) matches the canonical master.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { description, measure } from "../../scripts/skill-descriptions.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const MASTER = ".agents/skills";
const HOSTS = [".agents/skills", ".claude/skills"];
const COPIES = [...HOSTS, ...HOSTS.map((dir) => `plugin/cli/kit/files/core/${dir}`)];
const SKILLS = ["coordinate", "routing", "ask"];
// The three descriptions' combined UTF-8 bytes on aimain 92876168, the same on both hosts.
const BEFORE_BYTES = 481;
// The job each description must still name, so a dropped trigger fails.
const JOBS = {
  coordinate: [/start the build loop/, /start the loop/, /build the ready issues/, /keep building/],
  routing: [/choosing a model, effort or account/, /placing PMs/, /which model should do this/, /route this issue/],
  ask: [/agent needs the person/, /ping me/, /hands work on/, /stops or holds a running job/, /stop it/, /we won't start it yet/],
};

const read = (dir, name) => description(readFileSync(`${root}${dir}/${name}/SKILL.md`, "utf8"));

test("AC-12181902-1: WHEN each host lists these skills THEN their combined UTF-8 description bytes are lower than the same three on the starting revision", () => {
  for (const dir of HOSTS) {
    const listed = new Map(measure(`${root}${dir}`).map(({ file, bytes }) => [file.split("/").at(-2), bytes]));
    for (const name of SKILLS) assert.equal(typeof listed.get(name), "number", `${dir} lists ${name} with a one-line description`);
    const total = SKILLS.reduce((sum, name) => sum + listed.get(name), 0);
    assert.ok(total < BEFORE_BYTES, `${dir}: ${BEFORE_BYTES} B before, ${total} B after`);
  }
});

test("AC-12181902-2: WHEN the three descriptions are read in either copy THEN each still names its distinct job and matches its canonical text", () => {
  for (const name of SKILLS) {
    const canonical = read(MASTER, name);
    assert.ok(canonical, `${MASTER}/${name} has a one-line description`);
    for (const job of JOBS[name]) assert.match(canonical, job, `${name} still names its job`);
    for (const other of SKILLS.filter((n) => n !== name)) assert.notEqual(canonical, read(MASTER, other), `${name} differs from ${other}`);
    for (const dir of COPIES) assert.equal(read(dir, name), canonical, `${dir}/${name} matches ${MASTER}`);
  }
});
