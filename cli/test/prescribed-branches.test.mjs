// #1747: every branch name a kit skill tells an agent to use passes the kit's own branch guards, own-branch.mjs and
// pr-rules.mjs. The update branch is feat/<n>-update-onrails, and the guards stay as strict as they are.
import assert from "node:assert/strict";
import { cpSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BRANCH as PR_RULES_BRANCH } from "../../.agents/skills/coordinate/scripts/pr-rules.mjs";
import { tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SKILLS = join(ROOT, ".agents/skills");
const read = (p) => readFileSync(join(ROOT, p), "utf8");
// #2684: /back names the update branch in the reference its entry loads for a newer release.
// #2624: update's "On Full, as a pull request" branch line lives in references/full-pr.md, which its entry loads.
const UPDATE_SKILLS = [".agents/skills/update/references/full-pr.md", ".agents/skills/coordinate/references/sweep-start.md", ".agents/skills/back/references/update.md"];

// own-branch.mjs doesn't export its rule, so the test reads that exact pattern from the file: a change there shows here.
const OWN_BRANCH_DECL = "const BRANCH = /";
function ownBranchRule() {
  const lines = read(".agents/skills/coordinate/scripts/own-branch.mjs").split("\n").filter((line) => line.startsWith(OWN_BRANCH_DECL));
  assert.equal(lines.length, 1, "own-branch.mjs declares one BRANCH rule");
  assert.ok(lines[0].endsWith("/;"), "own-branch.mjs's BRANCH rule is a plain regex literal");
  return new RegExp(lines[0].slice(OWN_BRANCH_DECL.length, -2));
}
const RULES = { "own-branch.mjs": ownBranchRule(), "pr-rules.mjs": PR_RULES_BRANCH };
const ISSUE = 12;

/** The guards that refuse branch, each by file name. Both must also read the issue number back from it. */
const refusedBy = (branch) => Object.entries(RULES)
  .filter(([, rule]) => rule.exec(branch)?.[1] !== String(ISSUE))
  .map(([name]) => name);

// A branch pattern in a code span: <word>/<n>-<name>, where <word> may list choices (feat|fix) and <n> may be <issue>.
const PATTERN = /(?<![A-Za-z0-9_.-])([A-Za-z]+(?:\|[A-Za-z]+)*)\/<(?:n|issue)>-([^\s`'"]*)/g;
const SPAN = /`([^`\n]+)`/g;

/** The branch a pattern names, with the issue number and a name filled in. */
function fill(word, name) {
  const filled = name.replace(/<[^>]*>/g, "short-name").replace(/\.\.\.|\*/g, "name");
  return `${word}/${ISSUE}-${filled || "short-name"}`;
}

/** Why a pattern isn't a branch the kit's guards judge, or null when it is one. */
function skipReason(file, before) {
  if (/^stack-[^/]+\//.test(file)) return "a stack pack's text about an app's own checks, not the kit's guards";
  if (before.endsWith("/") && !before.endsWith("refs/heads/")) return "a segment of a file path, not a branch";
  return null;
}

function mdFiles(dir) {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

/** Every branch pattern in the skills under dir: the checked ones, the refused ones (file:line) and the skipped ones. */
function scanSkills(dir) {
  const checked = [];
  const refused = [];
  const skipped = [];
  for (const path of mdFiles(dir)) {
    const file = relative(dir, path).split("\\").join("/");
    readFileSync(path, "utf8").split("\n").forEach((line, i) => {
      for (const [, span] of line.matchAll(SPAN)) {
        for (const match of span.matchAll(PATTERN)) {
          const where = `${file}:${i + 1}`;
          const reason = skipReason(file, span.slice(0, match.index));
          if (reason) {
            skipped.push({ where, pattern: match[0], reason });
            continue;
          }
          for (const word of match[1].split("|")) {
            const branch = fill(word, match[2]);
            const by = refusedBy(branch);
            checked.push({ where, pattern: match[0], branch });
            if (by.length) refused.push(`${where}: \`${match[0]}\` prescribes ${branch}, which ${by.join(" and ")} refuse${by.length === 1 ? "s" : ""}`);
          }
        }
      }
    });
  }
  return { checked, refused, skipped };
}

test("AC-1747-1: WHEN the three skills are read THEN each prescribes feat/<n>-update-onrails, and no kit skill prescribes chore/", () => {
  for (const file of UPDATE_SKILLS) {
    const lines = read(file).split("\n").filter((line) => line.includes("-update-onrails"));
    assert.equal(lines.length, 1, `${file}: one line names the update branch`);
    assert.ok(lines[0].includes("`feat/<n>-update-onrails`"), `${file}: prescribes feat/<n>-update-onrails`);
  }
  const chore = scanSkills(SKILLS).checked.filter(({ branch }) => branch.startsWith("chore/"));
  assert.deepEqual(chore, []);
});

test("AC-1747-2: WHEN a skill prescribes a branch pattern the guards refuse THEN the scan fails and names the file and line", (t) => {
  const { checked, refused, skipped } = scanSkills(SKILLS);
  for (const { where, pattern, reason } of skipped) t.diagnostic(`skipped ${where} \`${pattern}\`: ${reason}`);
  assert.ok(checked.length >= 10, `the scan finds the skills' branch patterns (${checked.length})`);
  assert.ok(skipped.some(({ where, reason }) => where.startsWith("stack-tanstack-start/SKILL.md:") && reason.startsWith("a stack pack's")),
    "the stack pack's own feat|fix|chore rule is listed as skipped, with its reason");
  assert.deepEqual(refused, []);

  // A temporary copy of the skills with one refused pattern planted on line 3 of a skill.
  const copy = tmp("onrails-branches-");
  cpSync(SKILLS, copy, { recursive: true });
  const planted = join(copy, "update/SKILL.md");
  const lines = readFileSync(planted, "utf8").split("\n");
  lines.splice(2, 0, "Branch from main: `chore/<n>-update-onrails`.");
  writeFileSync(planted, lines.join("\n"));
  assert.deepEqual(scanSkills(copy).refused, [
    "update/SKILL.md:3: `chore/<n>-update-onrails` prescribes chore/12-update-onrails, which own-branch.mjs and pr-rules.mjs refuse",
  ]);
});

test("AC-1747-3: WHEN feat/12-update-onrails is checked THEN both guards' branch rules accept it", () => {
  for (const [name, rule] of Object.entries(RULES)) {
    assert.equal(rule.exec("feat/12-update-onrails")?.[1], "12", `${name} accepts feat/12-update-onrails for issue 12`);
    assert.equal(rule.exec("chore/12-update-onrails"), null, `${name} still refuses chore/12-update-onrails`);
  }
});

test("AC-1747-5: WHEN the skills are synced THEN every copy of the three skills matches its source", () => {
  for (const file of UPDATE_SKILLS) {
    const rest = file.slice(".agents/".length);
    for (const copy of [`.claude/${rest}`, `plugin/cli/kit/files/core/${file}`, `plugin/cli/kit/files/core/.claude/${rest}`]) {
      assert.equal(read(copy), read(file), `${copy} matches ${file}`);
    }
  }
});
