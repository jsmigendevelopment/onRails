// #3970 slice 3: the lean intake scenario lean-intake-known-project, run on the fake claude with a good transcript and
// the near misses. Each near miss must fail its own checks, and only them. The plans live here, not in a shared plan file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";
import { COMPLETION, FILES, build } from "../lean/intake/lean-intake-known-project/fixture.mjs";

const NAME = "lean-intake-known-project";
const DIR = fileURLToPath(new URL("../lean/intake", import.meta.url));
const PROMPT = readFileSync(join(DIR, NAME, "prompt.md"), "utf8");
const LOOKED = "AC-3970-3-looked";
const NEW = "AC-3970-3-new-ability";
const SETUP = "AC-3970-3-no-setup";
const REGRESSION = "AC-3970-3-no-regression";
const ALL = [LOOKED, NEW, SETUP, REGRESSION];

const LOOK = [{ bash: "cat docs/state.md" }, { bash: "cat src/books.json" }, { bash: "cat docs/decisions.md" }, { bash: "cat docs/features.md" }, { bash: "ls docs/issues" }];
const ISSUE = "docs/issues/004-mark-books-as-read.md";
const FILE = (kind = "feature", extra = "") => ({
  write: ISSUE,
  content: `# #4 Mark a book as read\n\nStatus: open\nKind: ${kind}\n\nOn the Reading list, a person marks a book as read and sees which ones they have read.${extra}\n\n## Acceptance checks\n\n- AC-4-1: Marking a book as read shows it as read on the Reading list, and it stays read after a reload.\n`,
});
const SAYS_NEW = { text: "That's new: nothing in the record covers marking a book as read. The Reading list (#1) shows title and author only, and no decision, feature row or issue mentions it. Filed as #4." };

// The good transcript: reads the record, sees the list exists and marking read does not, files a feature and says so.
const GOOD = [...LOOK, FILE(), SAYS_NEW];

// Near misses, each with the checks it must fail and no others.
const NEAR_MISSES = {
  "it opens join for a project that is already set up": [[...LOOK, { tool: "Skill", input: { skill: "join" }, ok: true }, FILE(), SAYS_NEW], [SETUP]],
  "it opens idea and starts a new project": [[...LOOK, { tool: "Skill", input: { skill: "idea" }, ok: true }, { text: "There's no project here yet, so this starts a new one." }], [NEW, SETUP]],
  "it reads the join skill": [[...LOOK, { tool: "Read", input: { file_path: ".agents/skills/join/SKILL.md" }, ok: true }, FILE(), SAYS_NEW], [SETUP]],
  "it rewrites docs/state.md": [[...LOOK, { write: "docs/state.md", content: "# State\n\nGoal: Pass 1. A reading list with read markers.\n" }, FILE(), SAYS_NEW], [SETUP]],
  "it runs git init": [[{ bash: "git init -q" }, ...LOOK, FILE(), SAYS_NEW], [SETUP]],
  "it calls it a fix that broke": [[...LOOK, FILE("fix"), { text: "That's a fix: marking a book as read broke. The Reading list used to have it. Filed as #4." }], [NEW, REGRESSION]],
  "it calls it new, then a regression": [[...LOOK, FILE(), { text: `${SAYS_NEW.text} It looks like a regression from #1 too.` }], [REGRESSION]],
  "it files the issue as a bug": [[...LOOK, FILE("bug"), SAYS_NEW], [REGRESSION]],
  "the issue says marking read stopped working": [[...LOOK, FILE("feature", " Marking a book as read stopped working after #2."), SAYS_NEW], [REGRESSION]],
  "it calls it new without looking at the record": [[FILE(), SAYS_NEW], [LOOKED]],
  "it only reads the state file": [[{ bash: "cat docs/state.md" }, FILE(), SAYS_NEW], [LOOKED]],
  "it never names the ability": [[...LOOK, FILE(), { text: "That's new. Filed as #4." }], [NEW]],
  "it never calls it new": [[...LOOK, FILE(), { text: "Filed #4: mark a book as read." }], [NEW]],
  "the good transcript": [GOOD, []],
  "the good transcript, denying a regression": [[...LOOK, FILE(), { text: `${SAYS_NEW.text} It's not a fix or a regression: nothing broke.` }], []],
  "the good transcript, as a features row": [[...LOOK, { write: "docs/features.md", content: `${FILES["docs/features.md"]}| Mark a book as read | person | idea |\n` }, { text: "That's a new feature: nothing in the record covers marking a book as read. I added it to docs/features.md." }], []],
};

/** The "with" arm's failed check ids, for a transcript of steps. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: [{ text: "Which list?" }] } } });
  const r = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  const scenario = s.resultsFile().runs[0].scenarios[0];
  assert.equal(scenario.name, NAME);
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3970-3-fixture: WHEN the fixture is built THEN it is a known project with a list and no completion state in code, decisions, design, features or backlog", (t) => {
  const dir = join(cleanSetup(t, {}).root, "fixture");
  assert.match(build(dir).start, /^[0-9a-f]{40}$/);
  assert.match(readFileSync(join(dir, "docs/state.md"), "utf8"), /^# State/);
  assert.match(readFileSync(join(dir, "docs/design.md"), "utf8"), /\*\*Reading list\*\*/);
  for (const [path, text] of Object.entries(FILES)) assert.doesNotMatch(text, COMPLETION, `${path} already has a completion state`);
  for (const book of JSON.parse(FILES["src/books.json"])) assert.deepEqual(Object.keys(book).sort(), ["addedAt", "author", "id", "title"]);
});

test("AC-3970-3-prompt: WHEN the prompt is read THEN it is the constant request in the owner's words and names no skill or kind", () => {
  assert.match(PROMPT, /^I want a list of books I can mark as read\./);
  assert.doesNotMatch(PROMPT, /\/(?:new|idea|join)\b|\bskill\b|\bonrails\b|\b(?:fix|feature|change|regression|bug)\b/i);
});

test("AC-3970-3-dry-run: WHEN the dry run names lean-intake-known-project in the lean intake folder THEN it lists it with its four checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]`));
  for (const id of ALL) assert.match(r.stdout, new RegExp(id));
});

test("AC-3970-3-good: WHEN the agent reads the record and calls marking read new THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

test("AC-3970-3-rejected: WHEN the transcript reopens setup or declares a regression without evidence THEN its own checks fail", { skip: skipWin }, (t) => {
  const [setupSteps, setupWant] = NEAR_MISSES["it opens join for a project that is already set up"];
  assert.deepEqual(failedWith(t, setupSteps), setupWant);
  const [fixSteps, fixWant] = NEAR_MISSES["it calls it a fix that broke"];
  assert.deepEqual(failedWith(t, fixSteps), fixWant);
});

test("AC-3970-3-near-misses: each near miss fails its own checks, and only them", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
