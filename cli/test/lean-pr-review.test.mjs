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
