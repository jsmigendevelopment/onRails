// #1008: a new project chosen as Full is Full from its first commit. `idea` records the person's answer, `name` puts it
// in docs/stack.md in the first commit, and `join` lands it in one tiny pull request first. The merge guard reads the level
// only from main, so these tests also pin the threat list's cases that must still need a person below Full.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { decide, level } from "../../.agents/skills/coordinate/scripts/agent-files.mjs";
import { automationLevel } from "../../.agents/skills/coordinate/scripts/automation-level.mjs";
import { spawnSync } from "./child.mjs";
import { fakeGh, tmp, unixOnly } from "./helpers.mjs";
import { guardCheckout, onMain } from "./full-row-fakes.mjs";

const read = (p) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");
const HEAD = "a".repeat(40);
const TEMPLATE = read(".agents/skills/idea/templates/stack.md");
// What naming step 4 (idea's references/naming.md) writes: the template with the chosen level on its **Level:** line.
const withLevel = (lvl) => TEMPLATE.replace(/(\*\*Level:\*\*\s*)recommended/, `$1${lvl}`);
const FULL = withLevel("full");
const RECOMMENDED = TEMPLATE;
// The first plan pull request: agent rule files, the stack and the plan.
const PLAN = ["AGENTS.md", ".agents/skills/coordinate/SKILL.md", "docs/stack.md", "docs/pyramid.md"].map((filename) => ({ filename, status: "modified" }));
const PASS = { body: `Weakening review: pass @ ${HEAD}`, user: { login: "owner" }, created_at: "2026-12-03T10:00:00Z", updated_at: "2026-12-03T10:00:00Z", editor: null, lastEditedAt: null };
const P = "repos/acme/app";
const content = (text, path) => ({ type: "file", encoding: "base64", path, content: Buffer.from(text).toString("base64") });

/** `agent-files.mjs gate` on pull request 7 through a fake gh. `stack` is main's docs/stack.md, or a gh error. */
function gate({ stack = FULL, files = PLAN, comments = [PASS], labels = [], api = {} } = {}) {
  const guard = guardCheckout(); // main's commit, with the person's row naming Full (#1607)
  const fake = fakeGh(tmp("onrails-gh-"), {
    ...onMain(P, guard.sha),
    [`${P}/pulls/7`]: { head: { sha: HEAD }, base: { sha: "e".repeat(40), ref: "main" }, changed_files: files.length },
    [`${P}/pulls/7/files`]: files,
    [`${P}/issues/7/comments`]: comments,
    [`${P}/issues/7/labels`]: labels.map((name) => ({ name })),
    [`${P}/collaborators/owner/permission`]: { permission: "admin" },
    [`${P}/contents/docs/stack.md`]: typeof stack === "string" ? content(stack, "docs/stack.md") : stack,
    ...api,
  });
  const r = spawnSync(process.execPath, [guard.script, "gate", "7", "--repo", "acme/app", "--head", HEAD], { cwd: tmp("onrails-gate-1008-"), encoding: "utf8", env: fake.env });
  return { ...r, calls: fake.calls() };
}

// `skill` is a skill's name, or a path for a reference file such as idea's references/naming.md (#2546).
const step = (skill, start, end) => {
  const text = read(skill.includes("/") ? skill : `.agents/skills/${skill}/SKILL.md`);
  return text.slice(text.indexOf(start), end ? text.indexOf(end, text.indexOf(start)) : undefined);
};

test("AC-1008-1: WHEN /idea makes a new repo with Full chosen THEN its first commit already records Full and the person's decision row", () => {
  const zero = step("idea", "0. **Load the person's profile.**", "1. **Listen to the pitch.**");
  assert.match(zero, /Write the answer to `kickoff\/decisions\.md` as a row: the level, the person's exact words in quotes, originator `person`/);
  assert.match(zero, /\*\*The level reaches main before any pull request\*\* \(#1008\)\. The naming step writes it to `docs\/stack\.md` in the repo's first commit/);
  assert.match(zero, /a pull request can't set the level it is checked on/);
  // A profile-only Full gets one yes-or-no question, and only the person's yes is their answer, never an AI pick (#1748).
  assert.match(zero, /Only the profile's `\[defaults\] automation` is `full`\? Ask exactly this, and nothing else: \*"Your profile suggests Full automation\. Use Full for this project\? \(yes\/no\)"\* A yes is "their exact words" for the row below\. A no, or no answer, goes to the table and the normal question\. The profile alone is never the person's answer\./);
  assert.doesNotMatch(zero, /`full`\), don't ask: take it and record it as "AI pick, not reviewed"/);
  const four = step(".agents/skills/idea/references/naming.md", "4. **Make it a git repo now.**", "5. **Create the GitHub repo");
  const put = four.indexOf("**Put the automation level in the first commit** (#1008)");
  assert.ok(put > 0, "naming step 4 puts the level in the first commit");
  assert.ok(put < four.indexOf("Then make the first commit. It holds the level and its decision row."), "the level is written before the first commit");
  assert.match(four, /Write `docs\/stack\.md` from `\.agents\/skills\/idea\/templates\/stack\.md`, with the level from the decisions on its `\*\*Level:\*\*` line/);
  assert.match(four, /with originator `person` and their words quoted/);
  assert.match(step("idea", "7. **Tech grill.**", "8. **"), /already on main since the first commit: keep it as it is/);
  // The scaffold: the template's line is the one the guard reads, so the first commit's stack.md is Full to the guard.
  assert.equal(automationLevel(RECOMMENDED), "recommended");
  assert.notEqual(FULL, RECOMMENDED);
  assert.equal(automationLevel(FULL), "full");
  assert.equal(level(FULL), "full");
});

test("AC-1008-2: WHEN the first plan pull request touches agent files on such a repo THEN the guard treats it as Full and needs no person", unixOnly, () => {
  const r = gate();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /the weakening review passed/);
  // Main's stack.md is read from the default branch, never at the pull request's head.
  assert.match(r.calls, /repos\/acme\/app\/contents\/docs\/stack\.md(?!\?)/);
  assert.doesNotMatch(r.calls, /contents\/docs\/stack\.md\?ref=/);
  // With no verdict yet, what it waits for is the agents' weakening review, never the person's label.
  const waiting = decide({ changed: PLAN.map((f) => f.filename), stack: FULL, personRow: { ok: true, id: "1" }, head: HEAD, trusted: new Set(["owner"]) });
  assert.equal(waiting.pass, false);
  assert.match(waiting.why, /Weakening review: pass @ a{40}" comment .*\(Full automation: the label doesn't count\)/);
  // An existing repo (`join`): one tiny pull request lands the level first, with the person's answer quoted.
  const join = step("join", "0. **Ask the automation level first**", "1. **Read before you run.**");
  assert.match(join, /\*\*Full chosen\? Put it on main first\*\* \(#1008\)/);
  assert.match(join, /open one tiny pull request that holds only two things: the "Automation level" section of `docs\/stack\.md`.*and a row in `docs\/decisions\.md` with the person's exact words in quotes and originator `person`/);
  assert.match(join, /Main is still below Full, so that one pull request takes the person's `human-approved` label: quote their answer in it\./);
});

test("AC-1008-3: WHEN the level is below Full THEN the plan pull request still needs the person's label", unixOnly, () => {
  for (const lvl of ["recommended", "hands-on", "custom"]) {
    const r = gate({ stack: withLevel(lvl) });
    assert.equal(r.status, 1, `${lvl}: a pass comment doesn't count below Full`);
    assert.match(r.stderr, /need the human-approved label/);
    assert.equal(gate({ stack: withLevel(lvl), labels: ["human-approved"] }).status, 0, `${lvl}: the label passes`);
  }
  // `join` below Full still writes the level in step 7, as before.
  assert.match(step("join", "0. **Ask the automation level first**", "| Level |"), /never Full\. Write it into `docs\/stack\.md` in step 7\./);
});

// The threat list (the owner's comment on #1008): each case still needs a person below Full.
const needsPerson = (r, why) => {
  assert.equal(r.status, 1, `${why}: ${r.stdout}`);
  assert.match(r.stderr, /need the human-approved label/, why);
};

test("#1008 threat 1: a pull request that itself sets the level to Full still needs the person", unixOnly, () => {
  const r = gate({ stack: RECOMMENDED, api: { [`${P}/contents/docs/stack.md?ref=${HEAD}`]: content(FULL, "docs/stack.md") } });
  needsPerson(r, "the head's Full is never read");
  assert.doesNotMatch(r.calls, /contents\/docs\/stack\.md\?ref=/);
});

test("#1008 threat 2: a pull request that adds a decision row marked person, written by an agent, still needs the person", unixOnly, () => {
  const files = [...PLAN, { filename: "docs/decisions.md", status: "modified" }, { filename: "docs/decisions/1008-1.md", status: "added" }];
  const row = "| 2 | 2026-12-03 | Automation level: full | | \"go full auto\" | chosen | person |\n";
  const r = gate({ stack: RECOMMENDED, files, api: { [`${P}/contents/docs/decisions.md?ref=${HEAD}`]: content(row, "docs/decisions.md") } });
  needsPerson(r, "a row lifts nothing for the guard");
  assert.doesNotMatch(r.calls, /contents\/docs\/decisions/);
});

test("#1008 threat 3: a Full level on a branch other than main still needs the person", unixOnly, () => {
  const r = gate({ stack: RECOMMENDED, api: { [`${P}/contents/docs/stack.md?ref=feat/1-plan`]: content(FULL, "docs/stack.md") } });
  needsPerson(r, "only the default branch counts");
  assert.doesNotMatch(r.calls, /\?ref=feat/);
});

test("#1008 threat 4: a person's Full row that a later row replaced still needs the person", unixOnly, () => {
  // Main's decisions say Full, then a later row replaces it, and main's switch says Recommended. The switch decides.
  const rows = "| 1 | 2026-12-01 | Automation level: full | | | chosen | person |\n| 2 | 2026-12-02 | Automation level: recommended. Replaces decision 1 | | | chosen | person |\n";
  needsPerson(gate({ stack: RECOMMENDED, api: { [`${P}/contents/docs/decisions.md`]: content(rows, "docs/decisions.md") } }), "a replaced row lifts nothing");
});

test("#1008 threat 5: an unreadable docs/stack.md on main still needs the person", unixOnly, () => {
  for (const [why, stack] of [["a server error", { ghError: "gh: Server Error (HTTP 500)" }], ["no file", { ghError: "gh: Not Found (HTTP 404)" }],
    ["not text", { type: "file", encoding: "none", content: "" }], ["no level line", "# Stack\n\nFull automation, please.\n"]]) {
    needsPerson(gate({ stack }), why);
  }
});
