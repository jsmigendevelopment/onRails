// #2580: the held-record landing procedure loads only on the return path. The test installs the plugin's core kit into
// an empty folder, resolves every path retro's References table indexes in both mirrors, and selects the steps a
// standalone retro and a /back retro follow.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { init } from "../src/init.mjs";
import { exists, logger, read, tmp } from "./helpers.mjs";

const coreKitDir = fileURLToPath(new URL("../../plugin/cli/kit/", import.meta.url));
const LAND_REF = "references/land-records.md";
const LAND_CMD = "insights.mjs land --now";
// Bytes of the entry file before #2580 moved step 7 out.
const BEFORE_BYTES = 10754;

/** The References table's indexed paths. */
function indexed(skill) {
  const section = skill.split(/^## References\n/m)[1];
  assert.ok(section, "retro has a References section");
  return [...section.split(/^## |^---$/m)[0].matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]);
}

/** The steps a caller follows, with every reference a followed step names loaded in. */
function selectSteps(skill, dir, { back }) {
  const steps = skill.split(/^## Steps\n/m)[1].split(/^## /m)[0].split(/\n(?=\d+\. \*\*)/);
  const followed = steps.filter((step) => back || !step.includes("Only when `/back` calls this skill"));
  const loaded = followed.flatMap((step) => [...step.matchAll(/`(references\/[^`]+)`/g)].map((m) => read(dir, m[1])));
  return [...followed, ...loaded].join("\n");
}

test("AC-2580-1: WHEN a standalone retrospective and a return from away select their steps THEN only the return path loads instructions to land held records", () => {
  const dir = tmp();
  assert.equal(init(dir, { kitDir: coreKitDir, home: tmp(), log: logger() }), 0);
  for (const kit of [".agents/skills", ".claude/skills"]) {
    const skill = read(dir, `${kit}/retro/SKILL.md`);
    const paths = indexed(skill);
    assert.ok(paths.includes(LAND_REF), `${kit}/retro indexes ${LAND_REF}`);
    for (const path of paths) assert.ok(exists(dir, `${kit}/retro/${path}`), `${kit}/retro/${path} resolves`);
    assert.ok(!skill.includes(LAND_CMD), `${kit}/retro/SKILL.md keeps no eager copy of the landing command`);
    assert.ok(Buffer.byteLength(skill, "utf8") < BEFORE_BYTES, `${kit}/retro/SKILL.md is smaller than ${BEFORE_BYTES} bytes`);
    const base = `${kit}/retro`;
    assert.ok(!selectSteps(skill, `${dir}/${base}`, { back: false }).includes(LAND_CMD), "a standalone retro loads no landing instructions");
    assert.ok(selectSteps(skill, `${dir}/${base}`, { back: true }).includes(LAND_CMD), "a /back retro loads them");
    // Carryover and routing stay in the entry file, for every retro.
    assert.match(skill, /^5\. \*\*Check the previous retros and carry their open actions\.\*\*/m);
    assert.match(skill, /^## Routing$/m);
  }
});
