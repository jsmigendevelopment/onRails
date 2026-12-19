// #2735 slice 1: the startup listing carries shorter descriptions for afk, back and automation. Each still names its
// own job (stepping away while work continues, returning for the overnight report, changing the level of autonomy),
// and every copy (both hosts in the repo, the plugin's core kit and the plugin's starter skills) matches the master.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { description, measure } from "../../scripts/skill-descriptions.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const MASTER = ".agents/skills";
const HOSTS = [".agents/skills", ".claude/skills"];
const COPIES = [...HOSTS, ...HOSTS.map((dir) => `plugin/cli/kit/files/core/${dir}`), "plugin/skills"];
const SKILLS = ["afk", "back", "automation"];
const PLUGIN_STARTERS = ["afk", "back"];
// The three descriptions' combined UTF-8 bytes on aimain 92876168, the same on both hosts.
const BEFORE_BYTES = 454;
// The job each description must still name, so a dropped trigger fails.
const JOBS = {
  afk: [/steps away/, /loop should keep going/, /"afk"/, /keep building while I sleep/],
  back: [/starts or returns to work/, /I'm back/, /what happened overnight/],
  automation: [/changes how much agents do alone/, /go full auto/, /hands-on mode/, /stop merging without me/],
};

const read = (dir, name) => description(readFileSync(`${root}${dir}/${name}/SKILL.md`, "utf8"));

test("AC-12181901-1: WHEN each host lists these skills THEN their combined UTF-8 description bytes are lower than the same three on the starting revision", () => {
  for (const dir of HOSTS) {
    const listed = new Map(measure(`${root}${dir}`).map(({ file, bytes }) => [file.split("/").at(-2), bytes]));
    for (const name of SKILLS) assert.equal(typeof listed.get(name), "number", `${dir} lists ${name} with a one-line description`);
    const total = SKILLS.reduce((sum, name) => sum + listed.get(name), 0);
    assert.ok(total < BEFORE_BYTES, `${dir}: ${BEFORE_BYTES} B before, ${total} B after`);
  }
});

test("AC-12181901-2: WHEN the three descriptions are read in either copy THEN each still names its distinct job and matches its canonical text", () => {
  for (const name of SKILLS) {
    const canonical = read(MASTER, name);
    assert.ok(canonical, `${MASTER}/${name} has a one-line description`);
    for (const job of JOBS[name]) assert.match(canonical, job, `${name} still names its job`);
    for (const other of SKILLS.filter((n) => n !== name)) assert.notEqual(canonical, read(MASTER, other), `${name} differs from ${other}`);
    for (const dir of COPIES) {
      // The plugin ships starter skills for afk and back only; automation has no plugin copy.
      if (dir === "plugin/skills" && !PLUGIN_STARTERS.includes(name)) continue;
      assert.equal(read(dir, name), canonical, `${dir}/${name} matches ${MASTER}`);
    }
  }
});
