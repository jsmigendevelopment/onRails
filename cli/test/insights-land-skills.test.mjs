// The skill instructions for batching insights records (#748 and #851).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const skill = (name) => readFileSync(join(REPO, `.agents/skills/${name}/SKILL.md`), "utf8");
const NOW_CMD = "`node .agents/skills/coordinate/scripts/insights.mjs land --now --repo <owner>/<repo>`";
// #2580: step 7's procedure lives in a reference that only the landing path loads.
const LAND_REF = "references/land-records.md";
const landRef = (kit = ".agents/skills") => readFileSync(join(REPO, `${kit}/retro/${LAND_REF}`), "utf8");
const LAND_LINE = `7. **Land the held records** (#748). Only when \`/back\` calls this skill: follow \`${LAND_REF}\`.`;

/** Checks step 7's place in the entry file, then returns the landing procedure from the reference it points at. */
function retroLandingStep(text, ref = landRef()) {
  const section = text.split(/^## /m).slice(1).find((part) => part.startsWith("Steps\n"));
  assert.ok(section, "retro has a Steps section");
  const lines = section.split("\n");
  const write = lines.findIndex((line) => line.startsWith("6. **Write it down.**"));
  const land = lines.findIndex((line) => line.startsWith("7. **Land the held records**"));
  assert.ok(write >= 0, "step 6 writes down the retro");
  assert.ok(land >= 0, "step 7 lands the held records");
  assert.ok(land > write, "landing follows the write-up");
  assert.ok(lines[land].includes(`\`${LAND_REF}\``), "step 7 points at the landing reference");
  const body = ref.split("\n").find((line) => line.startsWith("**Land the held records**"));
  assert.ok(body?.includes(NOW_CMD), "step 7 runs land --now");
  return body;
}

test("AC-748-6: retro lands held records after its own steps, and the synced copy has the command", () => {
  retroLandingStep(skill("retro"));
  assert.ok(landRef(".claude/skills").includes(NOW_CMD), "the synced copy has it too");
});

test("AC-748-6: the retro landing check rejects missing, misplaced and reordered steps", () => {
  const heading = "## Steps", write = "6. **Write it down.**", land = LAND_LINE, ref = `**Land the held records** ${NOW_CMD}`;
  assert.throws(() => retroLandingStep([write, land].join("\n"), ref), /has a Steps section/);
  assert.throws(() => retroLandingStep([heading, land].join("\n"), ref), /step 6 writes/);
  assert.throws(() => retroLandingStep([heading, write].join("\n"), ref), /step 7 lands/);
  assert.throws(() => retroLandingStep([heading, write, "## History", land].join("\n"), ref), /step 7 lands/);
  assert.throws(() => retroLandingStep([heading, land, write].join("\n"), ref), /landing follows the write-up/);
  assert.throws(() => retroLandingStep([heading, write, "7. **Land the held records**", "## History", `\`${LAND_REF}\``].join("\n"), ref), /points at the landing reference/);
  assert.throws(() => retroLandingStep([heading, write, land].join("\n"), "**Land the held records**\n" + NOW_CMD), /step 7 runs land --now/);
});

test("#851: only /back runs retro step 7", () => {
  const retro = skill("retro");
  assert.ok(retro.split("\n").includes(`${LAND_LINE} Any other caller skips this step.`), "step 7 is for /back only");
  assert.ok(retroLandingStep(retro).includes(`Only when \`/back\` calls this skill, run ${NOW_CMD}`), "only /back runs the landing command");
  assert.equal(landRef().split(NOW_CMD).length - 1, 1, "retro has one landing command");
  assert.equal(retro.split(NOW_CMD).length - 1, 0, "the entry file holds no copy of it");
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
  assert.match(retro, /^   - \*\*It prints "nothing to retro":\*\* say so in one line and skip the retro write-up\.\n(?:     - [^\n]+\n)*     - If `\/back` called this skill and the machine report has no findings, go straight to step 7\.\n     - Otherwise stop here\./m);
  assertRetroLandingOrder(retroLandingStep(retro));
});

test("AC-748-6 / AC-748-11: a quiet /back retro routes and records machine findings before landing", () => {
  const retro = skill("retro");
  assert.match(retro, /^   - \*\*It prints "nothing to retro":\*\*[^\n]*\n     - If `\/back` called this skill and the machine report has findings, follow Routing for each machine finding\. Add a "Retro" section to `docs\/state\.md` with the date and one line per finding with its issue link or "draft for the kit"\. Then go to step 7\.$/m);
  assertRetroLandingOrder(retroLandingStep(retro));
});

test("#851: a timed /retro caller lands the records after /retro returns with findings", () => {
  const retro = skill("retro");
  assert.match(retro, /^- For a timed `\/retro --since <window>` with findings, the caller lands the records after `\/retro` returns, with `references\/land-records\.md`\.$/m);
  assertRetroLandingOrder(retroLandingStep(retro));
});

test("AC-748-11: the retro landing check rejects commands in the wrong order", () => {
  const verify = "land --verify <number> --repo <owner>/<repo>";
  const squash = "squash-merge it as `coordinate` step 10 says";
  for (const commands of [[squash, verify, NOW_CMD], [verify, squash, NOW_CMD], [NOW_CMD, squash, verify]]) {
    const retro = `## Steps\n6. **Write it down.**\n${LAND_LINE}`;
    const ref = `**Land the held records** ${commands.join(", ")}`;
    assert.throws(() => assertRetroLandingOrder(retroLandingStep(retro, ref)), /land --now, verify, then squash-merge/);
  }
});

test("AC-748-11: retro verifies the records pull request and then squash-merges it", () => {
  assertRetroLandingOrder(retroLandingStep(skill("retro")));
});

test("#851: a /back run routes every machine finding outside the five-finding cap", () => {
  assert.match(skill("retro"), /A `\/back` run still routes and records every machine finding, each with its issue or draft and a state entry, whatever the cap\./);
});

test("#851: a gatherer error is reported, never quiet, and /back still reaches step 7", () => {
  assert.match(skill("retro"), /^   - \*\*The gatherer exits non-zero:\*\* report its error in one line\. It is never a quiet result\. If `\/back` called this skill, route and record the machine findings as above, then go to step 7\. Otherwise stop here\.$/m);
});

test("#851: any other caller that gets records lands them after /retro returns", () => {
  assert.match(skill("retro"), /^- Any other caller that gets records from `\/retro` lands them after it returns, with the same landing, verification and squash-merge\. `\/back` and `\/afk` land once, as above\.$/m);
});
