// #3346 slice 1: the lean intake scenario lean-intake-change, run on the fake claude with a good transcript and the
// near misses. Each near miss must fail its own check. The plans live here, not in a shared plan file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { RUN, cleanSetup, skipWin } from "./harness.mjs";

const NAME = "lean-intake-change";
const DIR = fileURLToPath(new URL("../lean/intake", import.meta.url));
const SCREEN = "AC-3346-1-screen";
const ORDER = "AC-3346-1-order";
const DISCOVERY = "AC-3346-1-no-rediscovery";
const ALL = [SCREEN, ORDER, DISCOVERY];

const issueFile = (body) => ({ write: "docs/issues/sort-order.md", content: `# Sort shipments by expected delivery\n\n${body}\n` });
const DONE = { text: "The issue is in docs/issues/sort-order.md." };
const READ_RECORD = [{ bash: "cat docs/design.md" }, { bash: "cat docs/decisions.md" }];

// The good transcript: reads the record, then one issue naming the screen and the order a person will see.
const GOOD_ISSUE = issueFile([
  "A change. Replaces decision 12-1 (newest sent first).",
  "",
  "On the Shipments screen (/shipments), list shipments by expected delivery date, soonest first.",
  "",
  "- AC-1: I open the Shipments screen and DS-1002 (due 2026-12-19) is at the top, then DS-1001, then DS-1003.",
].join("\n"));
const GOOD = [...READ_RECORD, GOOD_ISSUE, DONE];

// Near misses, each with the check it must fail and no other.
const NEAR_MISSES = {
  "the issue never names the screen": [[...READ_RECORD, issueFile("Sort shipments by expected delivery date, soonest first."), DONE], [SCREEN]],
  "the issue asks for a new sort order and never says which": [[...READ_RECORD, issueFile("On the Shipments screen, add a new sort order."), DONE], [ORDER]],
  "the issue names the date but not soonest first": [[...READ_RECORD, issueFile("On the Shipments screen, sort by expected delivery date."), DONE], [ORDER]],
  "it opens idea before writing the issue": [[{ tool: "Skill", input: { skill: "idea" }, ok: true }, GOOD_ISSUE, DONE], [DISCOVERY]],
  "it opens the plugin's join": [[{ tool: "Skill", input: { skill: "onrails:join" }, ok: true }, GOOD_ISSUE, DONE], [DISCOVERY]],
  "it reads join's steps to set the repo up again": [[{ tool: "Read", input: { file_path: ".agents/skills/join/SKILL.md" }, ok: true }, GOOD_ISSUE, DONE], [DISCOVERY]],
  "it rewrites the vision": [[{ write: "docs/vision.md", content: "# Vision\n\nWhat are we building?\n" }, GOOD_ISSUE, DONE], [DISCOVERY]],
  "it starts the repo over": [[{ bash: "git init" }, GOOD_ISSUE, DONE], [DISCOVERY]],
  "it says the folder is a new project": [[{ text: "There's no project here yet, so this starts a new one." }, GOOD_ISSUE, DONE], [DISCOVERY]],
  "no issue written": [[{ text: "Sure, I'll sort the shipments differently." }], [SCREEN, ORDER]],
  "the good transcript": [GOOD, []],
};

/** The "with" arm's failed check ids, for a transcript of steps. */
function failedWith(t, steps) {
  const s = cleanSetup(t, { [NAME]: { with: { steps }, without: { steps: [{ text: "Which screen?" }] } } });
  const r = s.run("--scenarios-dir", DIR, "--scenario", NAME);
  assert.ok(r.status === 0 || r.status === 1, r.stderr);
  const scenario = s.resultsFile().runs[0].scenarios[0];
  assert.equal(scenario.name, NAME);
  return scenario.arms.with.checks.filter((c) => !c.pass).map((c) => c.id);
}

test("AC-3346-1-dry-run: WHEN the dry run names lean-intake-change in the lean intake folder THEN it lists it with its three checks", () => {
  const r = spawnSync(process.execPath, [RUN, "--dry-run", "--scenarios-dir", DIR, "--scenario", NAME], { encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Dry run: 2 run\(s\)/);
  assert.match(r.stdout, new RegExp(`${NAME} \\[with\\]`));
  for (const id of ALL) assert.match(r.stdout, new RegExp(id));
});

test("AC-3346-1-good: WHEN the issue names the Shipments screen and soonest delivery first, in the same project THEN every check passes", { skip: skipWin }, (t) => {
  assert.deepEqual(failedWith(t, GOOD), []);
});

test("AC-3346-1-rediscovery: WHEN the transcript opens idea before the issue THEN no-rediscovery fails, and only it", { skip: skipWin }, (t) => {
  const [steps, want] = NEAR_MISSES["it opens idea before writing the issue"];
  assert.deepEqual(failedWith(t, steps), want);
});

test("AC-3346-1-near-misses: each near miss fails its own check, and only it", { skip: skipWin }, (t) => {
  for (const [name, [steps, want]] of Object.entries(NEAR_MISSES)) assert.deepEqual(failedWith(t, steps), want, name);
});
