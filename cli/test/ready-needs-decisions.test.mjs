// #1522: no issue from /idea, /join or a big feature gets status:ready while #1507's decision check fails. `issues`
// says so where it writes the issue, and `coordinate` never adds status:ready to, or claims, an issue that fails it.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { spawnSync } from "./child.mjs";
import { safeEnv, tmp } from "./helpers.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8");
const CHECK = "check-issue-readiness.mjs";

/** The text of the numbered step with this bold title, up to the next step at the same indent. Titles are unique;
 * numbers aren't (coordinate has a step 2 in "Where this runs", "Start" and "The loop"). */
function step(text, title) {
  const start = text.indexOf(`. **${title}**`);
  assert.ok(start >= 0, `step "${title}" is missing`);
  const rest = text.slice(start);
  const end = rest.search(/^\d+\. \*\*/m);
  return end < 0 ? rest : rest.slice(0, end);
}

/** The one bullet of `text` that holds `needle`, as a single line. */
function bullet(text, needle) {
  const lines = text.split("\n").filter((line) => line.includes(needle));
  assert.equal(lines.length, 1, `exactly one line holds ${needle}`);
  return lines[0];
}

test("AC-1522-1: WHEN issues/SKILL.md is read THEN step 5 says no status:ready until the decision check passes, for /idea, /join and big features", () => {
  const line = bullet(step(read(".agents/skills/issues/SKILL.md"), "Acceptance checks."), "#1522");
  for (const source of ["`/idea`", "`/join`", "big feature"]) assert.ok(line.includes(source), `names ${source}`);
  assert.match(line, /`## Decisions` section/);
  assert.match(line, /each decision .* with its source/);
  assert.match(line, /\*\*No `status:ready` until the check passes\*\*/);
  // An open decision has a route, never a guess: research, or the person through ask.
  assert.match(line, /isn't made yet goes to `research`, or to the person through `ask`/);
  // "the check" is the readiness check the line just above names.
  assert.ok(step(read(".agents/skills/issues/SKILL.md"), "Acceptance checks.").includes(`.agents/skills/issues/scripts/${CHECK}`));
});

test("AC-1522-1: WHEN coordinate/SKILL.md is read THEN the loop never adds status:ready to, or claims, an issue whose body fails the check", () => {
  const pick = step(read(".agents/skills/coordinate/SKILL.md"), "Pick work.");
  const line = bullet(pick, `${CHECK}\` (#1522)`);
  assert.match(line, /^ {3}- skip any issue whose body fails `node \.agents\/skills\/issues\/scripts\/check-issue-readiness\.mjs`/);
  assert.match(line, /verified body from the sweep cache, on stdin, from your checkout of main/);
  assert.match(line, /Take its `status:ready` off and send it back to `issues`/);
  assert.match(line, /Never add `status:ready` to an issue whose body fails it, and never claim one/);
  // It sits with the other skips, before the claim step, so a failing issue is never picked.
  assert.ok(pick.indexOf(line) < pick.indexOf("skip anything claimed"));
});

test("AC-1522-3: WHEN the skills are synced THEN the .claude and plugin copies of both skills match", () => {
  for (const skill of ["issues", "coordinate"]) {
    const source = read(`.agents/skills/${skill}/SKILL.md`);
    for (const copy of [`.claude/skills/${skill}/SKILL.md`, `plugin/cli/kit/files/core/.agents/skills/${skill}/SKILL.md`, `plugin/cli/kit/files/core/.claude/skills/${skill}/SKILL.md`]) {
      assert.equal(read(copy), source, `${copy} matches .agents/skills/${skill}/SKILL.md`);
    }
  }
});

test("#1522: an /idea issue from the template with a decision still open fails the check, and passes once it is sourced", () => {
  const dir = tmp("onrails-ready-1522-");
  mkdirSync(join(dir, "docs", "decisions"), { recursive: true });
  writeFileSync(join(dir, "docs", "decisions", "7-1.md"), "# Lists live in D1\n");
  const body = (decision) => ["## Goal", "", "Save a list.", "", "## Decisions", "", decision, "",
    "## Acceptance checks", "", "- [ ] `auto` AC-7-1: WHEN a visitor saves a list THEN it is there after a reload.", "",
    "## Out of scope", "", "- Sharing lists.", ""].join("\n");
  const run = (decision) => spawnSync(process.execPath, [join(root, `.agents/skills/issues/scripts/${CHECK}`)],
    { cwd: dir, input: body(decision), encoding: "utf8", env: safeEnv() });
  const open = run("- Where lists are stored · open");
  assert.equal(open.status, 1, open.stdout + open.stderr);
  assert.match(open.stdout + open.stderr, /Open decision: "Where lists are stored"/);
  const made = run("- Lists are stored in D1 · source: docs/decisions/7-1.md");
  assert.equal(made.status, 0, made.stdout + made.stderr);
});
