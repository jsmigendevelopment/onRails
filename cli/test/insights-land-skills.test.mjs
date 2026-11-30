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

test("AC-748-6: retro lands held records after its own steps, and the synced copy has the command", () => {
  retroLandingStep(skill("retro"));
  const copy = readFileSync(join(REPO, ".claude/skills/retro/SKILL.md"), "utf8");
  assert.ok(copy.includes(NOW_CMD), "the synced copy has it too");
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

test("#851: only /back runs retro step 7", () => {
  const retro = skill("retro");
  assert.ok(retroLandingStep(retro).includes(`Only when \`/back\` calls this skill, run ${NOW_CMD}`), "only /back runs the landing command");
  assert.equal(retro.split(NOW_CMD).length - 1, 1, "retro has one landing command");
  assert.match(retro, /^- `\/back` uses step 7\. `\/afk` lands its records after `\/retro` returns\.$/m);
});

const VERIFY = /land --verify <number> --repo <owner>\/<repo>/;
const SQUASH = /squash-merge it as `coordinate` step 10 says/;

function assertRetroLandingOrder(line) {
  const now = line.indexOf(NOW_CMD);
  const verify = line.search(VERIFY);
  const squash = line.search(SQUASH);
  assert.ok(now >= 0 && now < verify && verify < squash, "retro landing step must run land --now, verify, then squash-merge");
}

test("AC-748-6 / AC-748-11: a quiet /back retro skips the write-up and still lands the held records", () => {
  const retro = skill("retro");
  assert.match(retro, /^   - \*\*It prints "nothing to retro":\*\* say so in one line and skip the retro write-up\. If `\/back` called this skill, go straight to step 7\. Otherwise stop here\./m);
  assertRetroLandingOrder(retroLandingStep(retro));
});

test("AC-748-11: the retro landing check rejects commands in the wrong order", () => {
  const verify = "land --verify <number> --repo <owner>/<repo>";
  const squash = "squash-merge it as `coordinate` step 10 says";
  for (const commands of [[squash, verify, NOW_CMD], [verify, squash, NOW_CMD], [NOW_CMD, squash, verify]]) {
    const retro = `## Steps\n6. **Write it down.**\n7. **Land the held records** ${commands.join(", ")}`;
    assert.throws(() => assertRetroLandingOrder(retroLandingStep(retro)), /land --now, verify, then squash-merge/);
  }
});

test("AC-748-11: retro verifies the records pull request and then squash-merges it", () => {
  assertRetroLandingOrder(retroLandingStep(skill("retro")));
});
