// #2580: the held-record landing procedure loads only on the return path. The test installs the plugin's core kit into
// an empty folder, resolves every path retro's References table indexes in both mirrors, and selects the steps a
// standalone retro and a /back retro follow. #2672 does the same for kit lesson staging, which only a kit finding loads.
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

const LESSON_REF = "references/kit-lesson.md";
const STAGE_CMD = "kit-lesson.mjs stage <file>";
// Bytes of the entry file before #2672 moved the kit lesson staging steps out.
const BEFORE_2672_BYTES = 10506;

/** The Routing text a finding follows, with every reference its bullet names loaded in. */
function selectRouting(skill, dir, belongs) {
  const section = skill.split(/^## Routing\n/m)[1].split(/^## /m)[0];
  const [intro, ...bullets] = section.split(/\n(?=- \*\*)/);
  const bullet = bullets.find((b) => b.includes(`\`belongs: ${belongs}\``));
  assert.ok(bullet, `Routing has a bullet for belongs: ${belongs}`);
  const loaded = [...bullet.matchAll(/`(references\/[^`]+)`/g)].map((m) => read(dir, m[1]));
  return { text: [intro, bullet, ...loaded].join("\n"), loaded: loaded.length };
}

test("AC-2672-1: WHEN the installed retro instructions are followed for a project-only finding and for a kit finding THEN only the latter path loads the full reference and both paths retain their required steps", () => {
  const dir = tmp();
  assert.equal(init(dir, { kitDir: coreKitDir, home: tmp(), log: logger() }), 0);
  for (const kit of [".agents/skills", ".claude/skills"]) {
    const skill = read(dir, `${kit}/retro/SKILL.md`);
    const base = `${dir}/${kit}/retro`;
    assert.ok(indexed(skill).includes(LESSON_REF), `${kit}/retro indexes ${LESSON_REF}`);
    assert.ok(exists(dir, `${kit}/retro/${LESSON_REF}`), `${kit}/retro/${LESSON_REF} resolves`);
    assert.ok(!skill.includes(STAGE_CMD), `${kit}/retro/SKILL.md keeps no inline copy of the staging command`);
    assert.ok(Buffer.byteLength(skill, "utf8") < BEFORE_2672_BYTES, `${kit}/retro/SKILL.md is smaller than ${BEFORE_2672_BYTES} bytes`);

    const project = selectRouting(skill, base, "project");
    assert.equal(project.loaded, 0, "a project finding loads no reference");
    assert.ok(!project.text.includes(STAGE_CMD), "a project finding loads no staging steps");
    assert.match(project.text, /insights\.mjs write note kind_of=/, "a project finding still writes its note record");
    assert.match(project.text, /open an issue here with the `issues` skill/, "a project finding still opens a project issue");

    const kitPath = selectRouting(skill, base, "kit");
    assert.equal(kitPath.loaded, 1, "a kit finding loads the staging reference");
    assert.match(kitPath.text, /insights\.mjs write note kind_of=/, "a kit finding still writes its note record");
    assert.match(kitPath.text, /At every level, Full included, nothing goes upstream/, "the kit path stays local");
    assert.ok(kitPath.text.includes(`node .agents/skills/retro/scripts/${STAGE_CMD}`), "the kit path keeps the stage command");
    assert.match(kitPath.text, /Refused \(exit 1\)\? Rewrite it in the kit's own words and stage it once more, or drop it\./);
    assert.match(kitPath.text, /Exit 2\? Drop it and write "kit lesson not staged" in the retro\./);
    assert.match(kitPath.text, /"draft for the kit"/, "the kit path writes the draft link");
    assert.match(kitPath.text, /still a project issue/, "the kit path keeps the project fix routing");

    // Tool routing stays inline and loads nothing.
    const tool = selectRouting(skill, base, "tool");
    assert.equal(tool.loaded, 0, "a tool finding loads no reference");
    assert.match(tool.text, /no issue here\. Name it in the retro with its pointer and the workaround/);
  }
});

const WRITE_REF = "references/write-up.md";
// UTF-8 bytes of step 6 and of the entry file before #2742 (slice 5) moved the write-up procedure out.
const BEFORE_2742_STEP6_BYTES = 646;
const BEFORE_2742_BYTES = 9808;
// Lines only the full write-up procedure holds.
const TEMPLATE_COPY = "Copy `.agents/skills/retro/templates/retro.md` to `docs/retros/<date>-<scope>.md`";
const JSON_RERUN = "the same step 2 command with `--json`, to `docs/retros/<date>-<scope>.json`";
const PR_HANDOFF = "A background sub-agent commits and opens the pull request (rule 17)";
const FAILURE = "The `--json` rerun exits non-zero? Report its error in one line and go on: if `/back` called this skill, still go to step 7 once.";

/** Step 6 of the entry file, and what a worker reads once it follows step 6's pointers. */
function writeUp(skill, dir) {
  const steps = skill.split(/^## Steps\n/m)[1].split(/^## /m)[0].split(/\n(?=\d+\. \*\*)/);
  const step = steps.find((s) => s.startsWith("6. **Write it down.**"));
  assert.ok(step, "retro has step 6");
  const refs = [...step.matchAll(/`(references\/[^`]+)`/g)].map((m) => m[1]);
  for (const ref of refs) assert.ok(exists(dir, ref), `${ref} resolves`);
  return { step: step.trim(), refs, followed: [step, ...refs.map((ref) => read(dir, ref))].join("\n") };
}

test("AC-12182015-1: WHEN a worker reads retro without writing the retrospective THEN its entry file uses fewer bytes and omits the full write-up", () => {
  const dir = tmp();
  assert.equal(init(dir, { kitDir: coreKitDir, home: tmp(), log: logger() }), 0);
  for (const kit of [".agents/skills", ".claude/skills"]) {
    const skill = read(dir, `${kit}/retro/SKILL.md`);
    const { step } = writeUp(skill, `${dir}/${kit}/retro`);
    assert.ok(Buffer.byteLength(step, "utf8") < BEFORE_2742_STEP6_BYTES, `${kit} step 6 is smaller than ${BEFORE_2742_STEP6_BYTES} bytes`);
    assert.ok(Buffer.byteLength(skill, "utf8") < BEFORE_2742_BYTES, `${kit}/retro/SKILL.md is smaller than ${BEFORE_2742_BYTES} bytes`);
    // The trigger stays; the walkthrough lives in one place only, so a move that leaves both copies inline fails here.
    assert.match(step, /^6\. \*\*Write it down\.\*\* Once the actions are set, follow `references\/write-up\.md`/);
    for (const line of [TEMPLATE_COPY, JSON_RERUN, PR_HANDOFF]) {
      assert.ok(!skill.includes(line), `${kit}/retro/SKILL.md keeps no inline copy of: ${line}`);
      assert.ok(read(dir, `${kit}/retro/${WRITE_REF}`).includes(line), `${WRITE_REF} holds: ${line}`);
    }
    // Mandatory steps stay visible in the entry file.
    assert.ok(skill.includes("docs/retros/<date>-<scope>.md"), "the retro's path stays inline");
    assert.ok(step.includes(FAILURE), "the failed rerun and the step 7 hand-off stay inline");
    assert.match(step, /\*\*Done when\*\* both files exist, or the failed rerun is reported, and every finding in the retro has a link\./);
  }
});

test("AC-12182015-2: WHEN writing the retrospective after its action list is chosen THEN step 6 routes to instructions keeping the paired JSON rerun, failure report, action links and step 7 hand-off", () => {
  const dir = tmp();
  assert.equal(init(dir, { kitDir: coreKitDir, home: tmp(), log: logger() }), 0);
  for (const kit of [".agents/skills", ".claude/skills"]) {
    const skill = read(dir, `${kit}/retro/SKILL.md`);
    const base = `${dir}/${kit}/retro`;
    assert.ok(indexed(skill).includes(WRITE_REF), `${kit}/retro indexes ${WRITE_REF}`);
    const { refs, followed } = writeUp(skill, base);
    assert.deepEqual(refs, [WRITE_REF], "step 6 points at the write-up reference");
    assert.ok(followed.includes(TEMPLATE_COPY), "the template copy");
    assert.ok(followed.includes(JSON_RERUN), "the paired JSON rerun");
    assert.ok(followed.includes(FAILURE), "the failure report");
    assert.ok(followed.includes("Add one line under \"Retro\" in `docs/state.md`: the date, the scope and each finding's link."), "the action links in state");
    assert.ok(followed.includes("every finding in the retro has a link"), "every finding links");
    assert.ok(followed.includes(PR_HANDOFF), "the pull request hand-off");
    assert.match(followed, /If `\/back` called this skill, go on to step 7\. Any other caller skips it\./, "the step 7 hand-off");
    // A routine read (no write-up) loads none of it; landing stays out of the write-up.
    assert.ok(!selectSteps(skill, base, { back: false }).includes(LAND_CMD), "the write-up loads no landing command");
  }
  // The check catches a dangling pointer.
  const skill = read(dir, ".agents/skills/retro/SKILL.md").replace(`\`${WRITE_REF}\`:`, "`references/missing.md`:");
  assert.throws(() => writeUp(skill, `${dir}/.agents/skills/retro`), /references\/missing\.md resolves/);
});
