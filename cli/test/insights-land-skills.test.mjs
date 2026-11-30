// The skill instructions for batching insights records (#748 and #851).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const skill = (name) => readFileSync(join(REPO, `.agents/skills/${name}/SKILL.md`), "utf8");
const NOW_CMD = "`node .agents/skills/coordinate/scripts/insights.mjs land --now --repo <owner>/<repo>`";

function retroLandingStep(text) {
  const section = text.split(/^## /m).slice(1).find((part) => part.startsWith("Steps\n"));
  assert.ok(section, "retro has a Steps section");
  const lines = section.split("\n");
  const write = lines.findIndex((line) => line.startsWith("6. **Write it down.**"));
  const land = lines.findIndex((line) => line.startsWith("7. **Land the held records**"));
  assert.ok(write >= 0, "step 6 writes down the retro");
  assert.ok(land >= 0, "step 7 lands the held records");
  assert.ok(land > write, "landing follows the write-up");
  assert.ok(lines[land].includes(NOW_CMD), "step 7 runs land --now");
  return lines[land];
}

test("AC-748-6: WHEN the afk and retro skill texts are read THEN each says to run insights.mjs land --now, afk at the hard stop and retro after its own steps", () => {
  const afk = skill("afk");
  const stop = afk.slice(afk.indexOf("- **Hard stop:**"), afk.indexOf("\n\n", afk.indexOf("- **Hard stop:**")));
  assert.ok(stop.includes(NOW_CMD), "afk's hard stop runs land --now");
  retroLandingStep(skill("retro"));
  const copies = [".claude/skills/afk/SKILL.md", ".claude/skills/retro/SKILL.md"].map((p) => readFileSync(join(REPO, p), "utf8"));
  copies.forEach((text) => assert.ok(text.includes(NOW_CMD), "the synced copy has it too"));
});

test("AC-748-6: the retro landing check rejects missing, misplaced and reordered steps", () => {
  const heading = "## Steps", write = "6. **Write it down.**", land = `7. **Land the held records** ${NOW_CMD}`;
  assert.throws(() => retroLandingStep([write, land].join("\n")), /has a Steps section/);
  assert.throws(() => retroLandingStep([heading, land].join("\n")), /step 6 writes/);
  assert.throws(() => retroLandingStep([heading, write].join("\n")), /step 7 lands/);
  assert.throws(() => retroLandingStep([heading, write, "## History", land].join("\n")), /step 7 lands/);
  assert.throws(() => retroLandingStep([heading, land, write].join("\n")), /landing follows the write-up/);
  assert.throws(() => retroLandingStep([heading, write, "7. **Land the held records**", "## History", NOW_CMD].join("\n")), /step 7 runs land --now/);
});

test("#851: only /back runs retro step 7, and /afk lands once after the retro", () => {
  const retro = skill("retro");
  assert.ok(retroLandingStep(retro).includes(`Only when \`/back\` calls this skill, run ${NOW_CMD}`), "only /back runs the landing command");
  assert.equal(retro.split(NOW_CMD).length - 1, 1, "retro has one landing command");
  assert.match(retro, /^- `\/back` uses step 7\. `\/afk` lands its records after `\/retro` returns\.$/m);

  const stop = /^- \*\*Hard stop:\*\*[^\n]*\n((?: {2}- [^\n]*\n)+)/m.exec(skill("afk"))?.[1];
  assert.ok(stop, "afk has a hard stop with its own steps");
  const call = stop.indexOf("run `/retro` once");
  assert.ok(call >= 0 && stop.indexOf(NOW_CMD) > call, "afk lands after running the retro");
  assert.equal(stop.split(NOW_CMD).length - 1, 1, "afk has one landing command at the hard stop");
});

test("AC-748-6: the coordinate step names the held line and the three flags", () => {
  const text = skill("coordinate");
  const step10 = text.slice(text.indexOf("10. **End of sweep:**"), text.indexOf("## End of a pass"));
  assert.match(step10, /`held: <n> records, oldest <m> min; lands at 12 records, 90 min or with --now`/);
  assert.match(step10, /`--repo`, `--verify <pr>` and `--now`/);
});

const VERIFY = /land --verify <number> --repo <owner>\/<repo>/;
const SQUASH = /squash-merge it as `coordinate` step 10 says/;

function assertRetroLandingOrder(line) {
  const now = line.indexOf(NOW_CMD);
  const verify = line.search(VERIFY);
  const squash = line.search(SQUASH);
  assert.ok(now >= 0 && now < verify && verify < squash, "retro landing step must run land --now, verify, then squash-merge");
}

test("AC-748-11: the retro landing check rejects commands in the wrong order", () => {
  const verify = "land --verify <number> --repo <owner>/<repo>";
  const squash = "squash-merge it as `coordinate` step 10 says";
  for (const commands of [[squash, verify, NOW_CMD], [verify, squash, NOW_CMD], [NOW_CMD, squash, verify]]) {
    const retro = `## Steps\n6. **Write it down.**\n7. **Land the held records** ${commands.join(", ")}`;
    assert.throws(() => assertRetroLandingOrder(retroLandingStep(retro)), /land --now, verify, then squash-merge/);
  }
});

test("AC-748-11: WHEN the afk, retro and coordinate texts are read THEN afk and retro say to verify the number land --now prints and then squash it, and coordinate names the open-pull-request clause", () => {
  const afk = skill("afk");
  const at = afk.indexOf(NOW_CMD);
  const afkLanding = afk.slice(at, afk.indexOf("\n", at));
  assert.match(afkLanding, VERIFY, "afk");
  assert.match(afkLanding, SQUASH, "afk");
  assertRetroLandingOrder(retroLandingStep(skill("retro")));
  assert.ok(skill("coordinate").includes("`; open records pull request: <n>`"));
  assert.doesNotMatch(readFileSync(join(REPO, ".agents/skills/coordinate/references/insights.md"), "utf8"), /At the end of each sweep, `insights\.mjs land` opens one/);
});
