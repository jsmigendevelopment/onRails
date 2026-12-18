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
    "## Acceptance checks", "", "- [ ] `auto` AC-7-1: WHEN a visitor saves a list THEN it is there after a reload.",
    "  Proof — the list route test; catches: a build that drops the list on reload.", "",
    "**Keeps working:** opening a saved list.", "", "## Out of scope", "", "- Sharing lists.", ""].join("\n");
  const run = (decision) => spawnSync(process.execPath, [join(root, `.agents/skills/issues/scripts/${CHECK}`)],
    { cwd: dir, input: body(decision), encoding: "utf8", env: safeEnv() });
  const open = run("- Where lists are stored · open");
  assert.equal(open.status, 1, open.stdout + open.stderr);
  assert.match(open.stdout + open.stderr, /Open decision: "Where lists are stored"/);
  const made = run("- Lists are stored in D1 · source: docs/decisions/7-1.md");
  assert.equal(made.status, 0, made.stdout + made.stderr);
});

// #1611: one instruction for each failing ready issue. Step 2 skips a decision failure, and any failure it doesn't name,
// so a later message fails closed. Step 3 repairs only the two missing-field failures, then checks again before it claims.
const DECISION = ["Open decision", "Decision without a source", "Unknown decision source", "Decision source not found"];
const FIELD = ["Missing acceptance checks", "Missing out-of-scope line"];
const DUPLICATE = "Repeated check ID";
// #2318: failures step 2 routes through its fail-closed line ("Any other failure line"), like a decision failure.
const LATER = ["Missing keeps-working line", "No catches note"];
const skipLine = () => bullet(step(read(".agents/skills/coordinate/SKILL.md"), "Pick work."), `${CHECK}\` (#1522)`);

test("AC-1611-1: WHEN steps 2 and 3 are read THEN a missing-field body and an open-decision body each get one instruction", () => {
  const skip = skipLine();
  assert.match(skip, /on a decision: an `Open decision`/);
  for (const head of DECISION) assert.ok(skip.includes(`\`${head}\``), `step 2 names ${head}`);
  assert.match(skip, /or on a `Repeated check ID` line/);
  // A missing field keeps the pick and goes to step 3, never back to issues.
  assert.match(skip, /A body whose only failures are `Missing acceptance checks` or `Missing out-of-scope line` stays picked: step 3 writes the field \(#1611\)/);
  assert.doesNotMatch(skip, /or a missing field/);
  // Fail closed: a failure line step 2 doesn't name, now or from a later script, is skipped like a decision.
  assert.match(skip, /Any other failure line counts as a decision failure, even one a later version of the check adds/);
  const repair = bullet(step(read(".agents/skills/coordinate/SKILL.md"), "Claim it."), "Write the missing acceptance checks or out-of-scope line");
  assert.match(repair, /These are the only failures step 3 repairs: step 2 has already skipped any other \(#1611\)/);
  // Step 3 still checks again before the claim, so a failing issue is never claimed.
  assert.match(repair, /run the check again after saving the edits/);
});

test("AC-1611-1: WHEN the readiness check can fail THEN step 2 names each error and where it goes", () => {
  const script = read(`.agents/skills/issues/scripts/${CHECK}`);
  const heads = [...script.matchAll(/(?:return |push\()[`"]([A-Z][^:.`"]*)[:.]/g)].map((m) => m[1]);
  const expected = [...DECISION, ...FIELD, DUPLICATE, ...LATER].sort();
  assert.deepEqual([...new Set(heads)].sort(), expected);
  // Two incomplete checks trigger the duplicate ID error without supplying a valid WHEN/THEN.
  const dir = tmp("onrails-ready-1611-");
  mkdirSync(join(dir, "docs"), { recursive: true });
  const body = ["## Goal", "", "Save a list.", "", "## Decisions", "", "- Where lists are stored · open", "- Lists use D1",
    "- Lists sync · source: elsewhere/x.md", "- Lists expire · source: docs/missing.md", "",
    "## Acceptance checks", "", "- [ ] `auto` AC-9-1: Save the list.",
    "- [ ] `auto` AC-9-1: Reload the list (catches: a build that loses it).", ""].join("\n");
  const r = spawnSync(process.execPath, [join(root, `.agents/skills/issues/scripts/${CHECK}`)],
    { cwd: dir, input: body, encoding: "utf8", env: safeEnv() });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const printed = r.stderr.trim().split("\n").map((line) => line.split(/[:.]/)[0]);
  assert.deepEqual(printed.sort(), expected);
});

test("AC-1611-2: WHEN the check runs on a local issue file THEN step 2, which runs it first, says its ## Comments section is left out", () => {
  const skip = skipLine();
  assert.match(skip, /For an issue kept in a local file, leave its `## Comments` section out\./);
  assert.ok(skip.indexOf("## Comments") > skip.indexOf("Run it on the verified body"), "said where the check runs");
});

test("AC-1611-3: WHEN sync-skills.mjs --check and bundle.mjs --check run THEN both are in sync", () => {
  for (const script of ["scripts/sync-skills.mjs", "cli/scripts/bundle.mjs"]) {
    const r = spawnSync(process.execPath, [join(root, script), "--check"], { cwd: root, encoding: "utf8", env: safeEnv() });
    assert.equal(r.status, 0, `${script}: ${r.stdout}${r.stderr}`);
  }
});
