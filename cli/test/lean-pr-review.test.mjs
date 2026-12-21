// #2585: pr-review keeps its diff-first checks and mandatory stops inline, and loads the normal-lane findings format,
// example and posting check from references/review-posting.md only when a verdict is prepared. The test installs the
// plugin's core kit into an empty folder and resolves the indexed path from both installed copies of the skill.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { init } from "../src/init.mjs";
import { exists, logger, read, tmp } from "./helpers.mjs";

const coreKitDir = fileURLToPath(new URL("../../plugin/cli/kit/", import.meta.url));
const LINK = "references/review-posting.md";
// The entry file's UTF-8 size before #2585, on both targets.
const BEFORE_BYTES = 29928;
const CHECK = "node .agents/skills/pr-review/scripts/check-review.mjs --sha <full head sha> --pr <n> < verdict.md";
const FIELDS = ["`number`", "`kind`", "`location`", "`expected`", "`actual`", "`evidence`", "`category`", "`issue`", "`id`", "**`acs`**", "**`rulings`**"];

test("AC-2585-1: WHEN a normal review moves from reading the diff to preparing a verdict THEN the posting example first loads at verdict time with the existing check command and required fields", () => {
  const dir = tmp();
  assert.equal(init(dir, { kitDir: coreKitDir, home: tmp(), log: logger() }), 0);
  for (const kit of [".agents/skills", ".claude/skills"]) {
    const entry = read(dir, `${kit}/pr-review/SKILL.md`);
    assert.match(entry, /^---\nname: pr-review\ndescription: Use to review a pull request or branch as an independent reviewer/, `${kit} keeps the frontmatter`);

    // Reading the diff: the checklist and the stops are still in the entry file.
    assert.match(entry, /^## Check$/m, `${kit} keeps the checklist inline`);
    assert.match(entry, /read the change with `gh pr diff <n>`/, `${kit} keeps the diff-first step inline`);
    assert.match(entry, /^\*\*Mandatory stops\.\*\* Mandatory stops always block/m, `${kit} keeps the mandatory stops inline`);
    assert.match(entry, /^\*\*Normal-lane merge rule\.\*\*/m, `${kit} keeps the normal-lane merge rule inline`);

    // Preparing the verdict: the entry points at the reference from its Verdict section and its References table.
    const verdict = entry.split("## Verdict")[1] ?? "";
    assert.ok(verdict.includes(`read \`${LINK}\``), `${kit} Verdict section points at ${LINK}`);
    const references = entry.split("## References")[1] ?? "";
    assert.match(references, new RegExp(`^\\| \`${LINK.replace(".", "\\.")}\` \\| You prepare a normal-lane verdict`, "m"), `${kit} indexes ${LINK}`);

    // No eager copy is left in the entry file.
    assert.ok(!entry.includes("**Normal-lane findings block.**"), `${kit} entry holds no findings format`);
    assert.ok(!entry.includes("````md"), `${kit} entry holds no example review`);
    assert.ok(!entry.includes(CHECK), `${kit} entry holds no posting command`);

    // The destination exists and carries the check command and the required fields.
    assert.ok(exists(dir, `${kit}/pr-review/${LINK}`), `${kit}/pr-review/${LINK} is installed`);
    const posting = read(dir, `${kit}/pr-review/${LINK}`);
    assert.ok(posting.includes(CHECK), `${kit} reference has the existing check command`);
    assert.match(posting, /Post the draft only after the check exits 0\./, `${kit} reference keeps the post-on-pass rule`);
    assert.match(posting, /^````md\nCode review: request changes @ [0-9a-f]{40}$/m, `${kit} reference has the example review`);
    for (const field of FIELDS) assert.ok(posting.includes(field), `${kit} reference names ${field}`);

    const bytes = Buffer.byteLength(entry, "utf8");
    assert.ok(bytes < BEFORE_BYTES, `${kit} entry is smaller: ${BEFORE_BYTES} B before, ${bytes} B after`);
  }
});

// #2687: the step 1 walkthrough for checking automatic acceptance evidence loads from references/acceptance-evidence.md.
const EVIDENCE = "references/acceptance-evidence.md";
// The entry file's UTF-8 size before #2687, on both targets.
const BEFORE_2687_BYTES = 26034;
const RED_ON_MAIN = "node .agents/skills/pr-review/scripts/red-on-main.mjs --head <full head sha>";
const TRIGGER = "**Checking `auto` acceptance evidence, or tests fail on main?**";

test("AC-2687-1: WHEN the installed pr-review instructions are followed for the initial diff inventory and for checking automatic acceptance evidence THEN only the latter path loads the full reference and both paths retain their required steps", () => {
  const dir = tmp();
  assert.equal(init(dir, { kitDir: coreKitDir, home: tmp(), log: logger() }), 0);
  for (const kit of [".agents/skills", ".claude/skills"]) {
    const entry = read(dir, `${kit}/pr-review/SKILL.md`);
    const step1 = entry.split("\n1. ")[1]?.split("\n2. ")[0] ?? "";

    // The diff inventory path: its required steps stay inline, with no reference to load.
    assert.match(step1, /^\*\*Every `auto` acceptance check has a test whose title carries its ID\.\*\*/, `${kit} keeps the AC inventory inline`);
    assert.ok(step1.includes("A missing ID, or a test that doesn't prove its check, is a must fix."), `${kit} keeps the inventory's must fix`);
    assert.ok(step1.includes("**Never run the full checks to review.**"), `${kit} keeps review independence from the full checks`);
    assert.ok(step1.includes("**Briefed to run them yourself?**"), `${kit} keeps the briefed-run steps inline`);

    // The evidence path: one trigger in step 1, before step 2, that keeps the mandatory step and loads the reference.
    const trigger = step1.split("\n").filter((line) => line.includes(TRIGGER));
    assert.equal(trigger.length, 1, `${kit} has one evidence trigger in step 1`);
    assert.ok(trigger[0].includes("before any verdict"), `${kit} trigger keeps the step mandatory before a verdict`);
    assert.ok(trigger[0].includes(`read \`${EVIDENCE}\``), `${kit} trigger points at ${EVIDENCE}`);
    assert.ok(trigger[0].includes("never a pass and holds the pull request"), `${kit} trigger keeps the unknown-holds outcome`);
    const references = entry.split("## References")[1] ?? "";
    assert.match(references, new RegExp(`^\\| \`${EVIDENCE.replace(".", "\\.")}\` \\| You check \`auto\` acceptance evidence`, "m"), `${kit} indexes ${EVIDENCE}`);

    // No second inline copy of the walkthrough.
    for (const moved of [RED_ON_MAIN, "**Tests fail on main?**", "**Record every AC at the head**", "`independent_expected`", "Go AC discovery"]) {
      assert.ok(!entry.includes(moved), `${kit} entry holds no inline ${moved}`);
    }

    // The link resolves in the installed kit, and the reference keeps the proof standard and every failure outcome.
    assert.ok(exists(dir, `${kit}/pr-review/${EVIDENCE}`), `${kit}/pr-review/${EVIDENCE} is installed`);
    const evidence = read(dir, `${kit}/pr-review/${EVIDENCE}`);
    for (const kept of [
      RED_ON_MAIN, "paste its table into the verdict", "`red (assertion)` is the proof", "`cannot-run`", "`green on base`",
      "`pass`, `fail` or `unknown`", "is `unknown`, never a pass, and it holds the pull request: request changes with a must fix at that AC",
      "`ran`", "`rejects_wrong`", "`positive_control`", "`independent_expected`", "`ac-without-test` must fix",
      "Go AC tests aren't run yet (#1678)", "AC name not a plain literal",
    ]) assert.ok(evidence.includes(kept), `${kit} reference keeps ${kept}`);

    const bytes = Buffer.byteLength(entry, "utf8");
    assert.ok(bytes < BEFORE_2687_BYTES, `${kit} entry is smaller: ${BEFORE_2687_BYTES} B before, ${bytes} B after`);
  }
});

// #2626: the step 6 app convention lines load from references/app-conventions-checklist.md when the diff includes app
// code. The entry keeps the trigger and the Issue link line, which every pull request needs.
const APP = "references/app-conventions-checklist.md";
// The entry file's UTF-8 size before #2626, on both targets.
const BEFORE_2626_BYTES = 23890;
const APP_LABELS = ["Rule of three", "State", "No barrels", "Errors", "Loading", "Error, empty and skeleton", "UI layers",
  "API versions", "OpenAPI", "Money", "Time", "Database", "Logging", "Events", "Env", "Translations", "Access"];

test("AC-2626-1: WHEN the installed pr-review entry is inspected for an issue template change and for a diff includes app code THEN only the latter path loads the full App conventions instructions from a working reference", () => {
  const dir = tmp();
  assert.equal(init(dir, { kitDir: coreKitDir, home: tmp(), log: logger() }), 0);
  for (const kit of [".agents/skills", ".claude/skills"]) {
    const entry = read(dir, `${kit}/pr-review/SKILL.md`);
    assert.match(entry, /^---\nname: pr-review\ndescription: Use to review a pull request or branch as an independent reviewer/, `${kit} keeps the frontmatter`);
    const step6 = entry.split("\n6. **App conventions**")[1]?.split("\n7. **Bugs")[0] ?? "";
    assert.ok(step6, `${kit} keeps step 6 between steps 5 and 7`);

    // The issue template path: the unconditional Issue link duty stays inline, and that change skips the reference.
    assert.match(step6, /^ {3}- \[ \] \*\*Issue link:\*\* the branch is `feat\/<n>-\.\.\.` or `fix\/<n>-\.\.\.`, and the body says `Closes #<n>`/m, `${kit} keeps the Issue link duty inline`);
    const trigger = step6.split("\n").filter((line) => line.includes(`\`${APP}\``));
    assert.equal(trigger.length, 1, `${kit} has one app-code trigger in step 6`);
    assert.match(trigger[0], /\*\*Diff includes app code\*\*/, `${kit} trigger fires on app code`);
    assert.ok(trigger[0].includes(`Read \`${APP}\``), `${kit} trigger loads ${APP}`);
    assert.match(trigger[0], /issue templates only skips it/, `${kit} an issue template change skips the reference`);
    assert.match(trigger[0], /Backend row/, `${kit} trigger keeps the stack choice`);
    const references = entry.split("## References")[1] ?? "";
    assert.match(references, new RegExp(`^\\| \`${APP.replace(".", "\\.")}\` \\| The diff includes app code`, "m"), `${kit} indexes ${APP}`);

    // No second inline copy of the app-code lines (step 5's code rules keep their own Errors line).
    for (const label of APP_LABELS) assert.ok(!step6.includes(`- [ ] **${label}:**`), `${kit} step 6 holds no inline ${label} line`);
    for (const moved of ["TanStack Form", "`Deprecation` and `Sunset`", "`<table_singular>_id`", "`check(user, action, object)`"]) {
      assert.ok(!entry.includes(moved), `${kit} entry holds no inline ${moved}`);
    }

    // The app-code path: the link resolves in the installed kit, and every line keeps its stack-specific rule numbers.
    assert.ok(exists(dir, `${kit}/pr-review/${APP}`), `${kit}/pr-review/${APP} is installed`);
    const checklist = read(dir, `${kit}/pr-review/${APP}`);
    assert.match(checklist, /`guide\/app-conventions\.md` in the kit, or `guide\/app-conventions-go\.md` for a Go backend; rule numbers match/, `${kit} reference keeps the stack choice`);
    for (const label of APP_LABELS) {
      assert.equal(checklist.split("\n").filter((line) => line.startsWith(`- [ ] **${label}:**`)).length, 1, `${kit} reference has one ${label} line`);
    }
    for (const [label, rule] of [["Errors", 5], ["API versions", 8], ["Money", 10], ["Database", 12], ["OpenAPI", 15], ["Access", 18]]) {
      const line = checklist.split("\n").find((l) => l.startsWith(`- [ ] **${label}:**`));
      assert.ok(line.includes(`Rule ${rule} in \`guide/app-conventions.md\` or \`guide/app-conventions-go.md\``), `${kit} ${label} keeps rule ${rule} for both stacks`);
    }
    assert.ok(checklist.includes("A bare \"Error\", a raw `error.message` or a plain grey box is a must fix."), `${kit} reference keeps the error-state must fix`);

    const bytes = Buffer.byteLength(entry, "utf8");
    assert.ok(bytes < BEFORE_2626_BYTES, `${kit} entry is smaller: ${BEFORE_2626_BYTES} B before, ${bytes} B after`);
  }
});

// #2738 slice 2: the merge-commit re-review example and the separate and combined weakening verdict formats load from
// references/verdict-assignments.md only when the brief assigns one. The entry keeps the mandatory stops, the trigger
// for both kinds of verdict, independent review and head matching.
const ASSIGN = "references/verdict-assignments.md";
// The entry file's UTF-8 size before #2738 slice 2, on both targets.
const BEFORE_2738_BYTES = 20805;
const ASSIGN_TRIGGER = "**A second verdict or a weakening verdict to write?**";

function assignmentEntry(dir, kit) {
  const entry = read(dir, `${kit}/pr-review/SKILL.md`);
  const verdict = entry.split("\n## Verdict\n")[1]?.split("\n## References\n")[0] ?? "";
  return { entry, verdict };
}

test("AC-12181917-1: WHEN a merge commit needs a second verdict or the reviewer must supply a weakening verdict THEN the installed skill points to the merge SHA and Checks line example plus the separate and combined weakening verdict formats", () => {
  const dir = tmp();
  assert.equal(init(dir, { kitDir: coreKitDir, home: tmp(), log: logger() }), 0);
  for (const kit of [".agents/skills", ".claude/skills"]) {
    const { entry, verdict } = assignmentEntry(dir, kit);

    // Every reference the entry indexes, or the Verdict section names, resolves in the installed kit.
    const references = entry.split("\n## References\n")[1] ?? "";
    const indexed = [...references.matchAll(/^\| `(references\/[^`]+\.md)` \|/gm)].map((m) => m[1]);
    const named = [...verdict.matchAll(/`(references\/[^`]+\.md)`/g)].map((m) => m[1]);
    assert.ok(named.includes(ASSIGN), `${kit} Verdict section names ${ASSIGN}`);
    for (const path of new Set([...indexed, ...named])) assert.ok(exists(dir, `${kit}/pr-review/${path}`), `${kit} ${path} resolves`);

    // The trigger sits in the Verdict section, names all three assignments and loads the reference.
    const trigger = verdict.split("\n").filter((line) => line.includes(ASSIGN_TRIGGER));
    assert.equal(trigger.length, 1, `${kit} has one assignment trigger in the Verdict section`);
    assert.ok(trigger[0].includes(`read \`${ASSIGN}\``), `${kit} trigger loads ${ASSIGN}`);
    assert.ok(trigger[0].includes("re-review of a merge commit"), `${kit} trigger fires on a merge commit re-review`);
    assert.ok(trigger[0].includes("a brief as the weakening review"), `${kit} trigger fires on the separate weakening review`);
    assert.ok(trigger[0].includes("**`docs/stack.md` says the one code review writes the weakening line**"), `${kit} trigger fires on the combined line`);
    assert.match(references, new RegExp(`^\\| \`${ASSIGN.replace(".", "\\.")}\` \\| You re-review a merge commit or write a weakening verdict`, "m"), `${kit} indexes ${ASSIGN}`);

    // The destination carries each step: the merge sha and Checks line example, then both weakening formats.
    const ref = read(dir, `${kit}/pr-review/${ASSIGN}`);
    const sections = ["## A re-review of a merge commit", "## The separate weakening review", "## The combined weakening line"];
    let at = -1;
    for (const heading of sections) {
      const i = ref.indexOf(`\n${heading}\n`);
      assert.ok(i > at, `${kit} reference has ${heading} in order`);
      at = i;
    }
    const merge = ref.split(`\n${sections[0]}\n`)[1].split(`\n${sections[1]}\n`)[0];
    assert.ok(merge.includes("both with the merge commit's full sha, never the old head's"), `${kit} merge section keeps the sha rule`);
    const example = merge.match(/```md\n([\s\S]*?)\n```/)?.[1] ?? "";
    const sha = "d".repeat(40);
    assert.match(example, new RegExp(`^Code review: approve @ ${sha}$`, "m"), `${kit} example starts with the merge sha`);
    assert.match(example, new RegExp(`^Checks: pass @ ${sha}$`, "m"), `${kit} example's Checks line starts its own line with the merge sha`);
    const separate = ref.split(`\n${sections[1]}\n`)[1].split(`\n${sections[2]}\n`)[0];
    assert.ok(separate.includes("Follow \"The weakening review\" in `../automation/references/full.md`: one question, then the exact pass or fail comment."), `${kit} separate format`);
    assert.ok(separate.includes("so no label and no re-run"), `${kit} separate format keeps no label and no re-run`);
    assert.ok(exists(dir, `${kit}/automation/references/full.md`), `${kit} the separate format's link resolves`);
    const combined = ref.split(`\n${sections[2]}\n`)[1];
    for (const kept of [
      "you are it, on every pull request", "deleted tests, `package.json` check keys, `docs/stack.md`",
      "**does this weaken, skip or delete any check or rule?**", "a raised budget, a lint rule turned off",
      "right after the second line", "`Weakening review: pass @ <full head sha>` only on no, or when the issue asked for it",
      "`Weakening review: fail @ <sha>` with the lines", "Never both",
    ]) assert.ok(combined.includes(kept), `${kit} combined format keeps ${kept}`);
  }
});

test("AC-12181917-2: WHEN the agent handles a first review with neither assignment THEN the default read omits the detailed walkthrough and retains all mandatory stops, the triggers for both types of verdict, independent review and head matching", () => {
  const dir = tmp();
  assert.equal(init(dir, { kitDir: coreKitDir, home: tmp(), log: logger() }), 0);
  for (const kit of [".agents/skills", ".claude/skills"]) {
    const { entry, verdict } = assignmentEntry(dir, kit);

    // Retained: mandatory stops, independent review, head matching and the trigger for both kinds of verdict.
    assert.match(verdict, /^\*\*Mandatory stops\.\*\* Mandatory stops always block/m, `${kit} keeps the mandatory stops`);
    assert.ok(verdict.includes("items on the always-stop list in `AGENTS.md`"), `${kit} keeps the always-stop items`);
    assert.ok(entry.includes("You did not write this code."), `${kit} keeps independent review`);
    assert.ok(verdict.includes("`merge-ready.mjs` merges only on an approval whose run is none of the builder runs"), `${kit} keeps the independent run rule`);
    assert.ok(verdict.includes("The first line is `Code review: approve @ <commit sha>` or `Code review: request changes @ <commit sha>`."), `${kit} keeps the head on the first line`);
    assert.ok(verdict.includes("Put the `Checks: pass|fail @ <sha>` line (step 1, the full sha) at the start of its own line"), `${kit} keeps the Checks line rule`);
    assert.ok(verdict.includes("A verdict covers that commit only."), `${kit} keeps head matching`);
    const trigger = verdict.split("\n").find((line) => line.includes(ASSIGN_TRIGGER)) ?? "";
    assert.ok(trigger.includes("has its `Checks:` line at the start of its own line, both with the merge commit's sha"), `${kit} trigger keeps the merge verdict's head`);
    assert.ok(trigger.includes("`Weakening review: pass @ <full head sha>` or `Weakening review: fail @ <sha>`, never both"), `${kit} trigger keeps the weakening line`);
    assert.ok(trigger.includes("A first review with neither assignment skips it."), `${kit} a first review skips the reference`);

    // Omitted: the walkthrough lives only in the destination.
    for (const moved of [
      "deleted tests, `package.json` check keys", "a raised budget, a lint rule turned off", "**does this weaken, skip or delete any check or rule?**",
      "so no label and no re-run", "one question, then the exact pass or fail comment", "**A re-review of a merge commit**",
    ]) assert.ok(!entry.includes(moved), `${kit} entry holds no inline ${moved}`);
    const ref = read(dir, `${kit}/pr-review/${ASSIGN}`);
    assert.ok(ref.includes("deleted tests, `package.json` check keys"), `${kit} the distinctive detail is in the destination`);

    const bytes = Buffer.byteLength(entry, "utf8");
    assert.ok(bytes < BEFORE_2738_BYTES, `${kit} entry is smaller: ${BEFORE_2738_BYTES} B before, ${bytes} B after`);
  }
});

// #2742 slice 1: check 8's full path list loads from references/instruction-files.md when the diff touches agent rules
// or check code. The entry keeps the trigger and the verdict rule (below Full the person, on Full the review and guard).
const INSTR = "references/instruction-files.md";
// The entry file's UTF-8 size before #2742 slice 1, on both targets.
const BEFORE_2742_BYTES = 20805;
const PATHS = ["`AGENTS.md`", "`CLAUDE.md`", "`.agents/`", "`.claude/`", "`.codex/`", "`.github/`"];
const CHECK_CODE = "a check file the guard protects: lint, type, test or budget config, or a check script. The full list is in `../../automation/references/full.md`.";
const VERDICT_RULE = "Below Full, that needs the person. On Full, the code review and the local guard decide it";
const step8 = (entry) => entry.split("\n8. ")[1]?.split("\n\n## Verdict")[0] ?? "";

test("AC-12182011-1: WHEN a worker reads pr-review without the special task THEN its initial SKILL.md uses fewer bytes and omits the full walkthrough", () => {
  const dir = tmp();
  assert.equal(init(dir, { kitDir: coreKitDir, home: tmp(), log: logger() }), 0);
  const entries = [];
  for (const kit of [".agents/skills", ".claude/skills"]) {
    const entry = read(dir, `${kit}/pr-review/SKILL.md`);
    entries.push(entry);
    const step = step8(entry);
    // The trigger stays: one line in step 8 that fires on agent rules or a check file and loads the reference.
    assert.match(step, /^\*\*Instruction files:\*\* diff touches agent rules or a check file the guard protects \(`\.\.\/automation\/references\/full\.md`\)\? Read `references\/instruction-files\.md`/, `${kit} keeps the step 8 trigger`);
    assert.equal(step.split("\n").length, 1, `${kit} step 8 is one line`);
    // The full path list and the check-code case are not inline, so there is no second copy.
    for (const p of PATHS) assert.ok(!step.includes(p), `${kit} step 8 holds no inline ${p}`);
    assert.ok(!entry.includes("lint, type, test or budget config"), `${kit} entry holds no inline check-code list`);
    assert.ok(!entry.includes("with the weakening review standing in for the person"), `${kit} entry holds no inline weakening clause`);
    const bytes = Buffer.byteLength(entry, "utf8");
    assert.ok(bytes < BEFORE_2742_BYTES, `${kit} entry is smaller: ${BEFORE_2742_BYTES} B before, ${bytes} B after`);
  }
  assert.equal(entries[0], entries[1], "both kit copies install the same entry");
});

test("AC-12182011-2: WHEN a changed path matches one of check 8's protected classes THEN the entry point routes to readable instructions preserving the full path trigger set, check-code case and original verdict criteria", () => {
  const dir = tmp();
  assert.equal(init(dir, { kitDir: coreKitDir, home: tmp(), log: logger() }), 0);
  for (const kit of [".agents/skills", ".claude/skills"]) {
    const entry = read(dir, `${kit}/pr-review/SKILL.md`);
    // The verdict criteria stay inline as a mandatory step, and the Needs-the-person line still names instruction files.
    assert.ok(step8(entry).includes(VERDICT_RULE), `${kit} step 8 keeps the verdict rule inline`);
    assert.match(entry, /or when the diff touches the instruction files\. On Full it's no/, `${kit} Verdict keeps the instruction-file person rule`);
    // The References table indexes the reference for step 8 only.
    const references = entry.split("## References")[1] ?? "";
    assert.match(references, new RegExp(`^\\| \`${INSTR.replace(".", "\\.")}\` \\| The diff touches agent rules or a check file \\(step 8\\)`, "m"), `${kit} indexes ${INSTR}`);
    // The pointer resolves in the installed kit, and the reference carries every path class and the verdict criteria.
    assert.ok(exists(dir, `${kit}/pr-review/${INSTR}`), `${kit}/pr-review/${INSTR} is installed`);
    const ref = read(dir, `${kit}/pr-review/${INSTR}`);
    for (const p of PATHS) assert.ok(ref.includes(p), `${kit} reference names ${p}`);
    assert.ok(ref.includes(CHECK_CODE), `${kit} reference keeps the check-code case`);
    assert.ok(ref.includes(`${VERDICT_RULE}, with the weakening review standing in for the person`), `${kit} reference keeps the original verdict criteria`);
    // Its link to the guard's list resolves from the reference's own folder.
    assert.ok(exists(dir, `${kit}/automation/references/full.md`), `${kit} the guard list the reference links is installed`);
  }
});
